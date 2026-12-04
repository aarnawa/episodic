import { EventPublisher, type EventConsumer } from '@episodic/events';
import { createDatabase, initMetrics, type App } from '@episodic/service-kit';
import { bearer, metricValue, testAuth } from '@episodic/service-kit/testing';
import { flushRedis, migratedDatabase, testLogger, testRedis, truncateSchema } from '@episodic/testkit';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, excerptOf } from '../src/app.ts';
import { startConsumers } from '../src/consumers.ts';
import * as schema from '../src/db/schema.ts';

let app: App;
let url: string;
let database: ReturnType<typeof createDatabase<typeof schema>>;
const redis = testRedis(4);

const ana = { id: randomUUID(), handle: 'ana', role: 'member' as const };
const ben = { id: randomUUID(), handle: 'ben', role: 'member' as const };
const showId = randomUUID();
const ep = (season: number, episode: number) => ({ showId, episodeId: `00000000-0000-7000-8000-${String(season * 100 + episode).padStart(12, '0')}`, season, episode });

const as = async (user: typeof ana | null) => bearer(user);
const log = async (user: typeof ana, body: Record<string, unknown>) =>
  app.inject({ method: 'POST', url: '/logs', headers: await as(user), payload: { runtime: 45, ...body } });
const events = async (stream = 'ev:journal') =>
  ((await redis.xrange(stream, '-', '+')) as [string, string[]][]).map(([, f]) => JSON.parse(f[1]!));

beforeAll(async () => {
  initMetrics('journal');
  url = await migratedDatabase({ schema: 'journal', folder: fileURLToPath(new URL('../drizzle', import.meta.url)) });
  database = createDatabase({ url, schema, applicationName: 'journal-test' });
  app = await buildApp({
    db: database.db,
    events: new EventPublisher({ redis, producer: 'journal' }),
    auth: testAuth('journal'),
    logger: testLogger(),
  });
});

afterAll(async () => {
  await app.close();
  await database.close();
  redis.disconnect();
});

beforeEach(async () => {
  await truncateSchema(url, 'journal');
  await flushRedis(redis);
});

describe('logging', () => {
  it('logs a watch, tracks the effective rating and moves progress forward', async () => {
    const first = await log(ana, { ...ep(1, 3), rating: 8 });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({ log: { rating: 8, season: 1, episode: 3 }, progress: { season: 1, episode: 3 } });

    await log(ana, { ...ep(1, 3), rewatch: true }); // no rating: the effective rating stays 8
    await log(ana, { ...ep(1, 3), rating: 6, rewatch: true });
    await log(ana, { ...ep(1, 1), rating: 9 }); // earlier episode: progress stays at 1x3

    const logged = (await events()).filter((e) => e.type === 'episode.logged').map((e) => e.payload);
    expect(logged.map((p) => [p.rating, p.previousRating])).toEqual([
      [8, null],
      [8, 8],
      [6, 8],
      [9, null],
    ]);
    const progress = (await events()).filter((e) => e.type === 'progress.updated');
    expect(progress).toHaveLength(1);

    const mine = await app.inject({ method: 'GET', url: '/progress/me', headers: await as(ana) });
    expect(mine.json().items).toEqual([expect.objectContaining({ showId, season: 1, episode: 3 })]);
  });

  it('lets people set progress backwards on purpose', async () => {
    await log(ana, { ...ep(2, 5) });
    const res = await app.inject({ method: 'PUT', url: `/progress/me/${showId}`, headers: await as(ana), payload: { season: 1, episode: 2 } });
    expect(res.json()).toMatchObject({ season: 1, episode: 2 });
  });

  it('deletes only your own logs and reports the rating that remains', async () => {
    const older = (await log(ana, { ...ep(1, 1), rating: 4 })).json().log;
    const newer = (await log(ana, { ...ep(1, 1), rating: 10 })).json().log;
    expect((await app.inject({ method: 'DELETE', url: `/logs/${newer.id}`, headers: await as(ben) })).statusCode).toBe(404);

    const del = await app.inject({ method: 'DELETE', url: `/logs/${newer.id}`, headers: await as(ana) });
    expect(del.statusCode).toBe(200);
    const unlogged = (await events()).find((e) => e.type === 'episode.unlogged');
    expect(unlogged.payload).toMatchObject({ logId: newer.id, rating: 10, newRating: 4 });

    const left = await app.inject({ method: 'GET', url: `/logs/me?episodeId=${older.episodeId}`, headers: await as(ana) });
    expect(left.json().items.map((l: { id: string }) => l.id)).toEqual([older.id]);
  });

  it('counts logs by kind', async () => {
    const before = await metricValue('journal_logs_total', { kind: 'rewatch' });
    await log(ana, { ...ep(1, 1), rewatch: true });
    expect(await metricValue('journal_logs_total', { kind: 'rewatch' })).toBe(before + 1);
  });
});

describe('diary and stats', () => {
  it('pages the diary newest first and filters by month', async () => {
    for (const [i, day] of ['2026-10-03', '2026-11-01', '2026-11-15', '2026-11-20'].entries()) {
      await log(ana, { ...ep(1, i + 1), watchedOn: day });
    }
    const headers = await as(null);
    const p1 = (await app.inject({ method: 'GET', url: `/users/${ana.id}/diary?limit=3`, headers })).json();
    expect(p1.items.map((l: { watchedOn: string }) => l.watchedOn)).toEqual(['2026-11-20', '2026-11-15', '2026-11-01']);
    const p2 = (await app.inject({ method: 'GET', url: `/users/${ana.id}/diary?limit=3&cursor=${p1.nextCursor}`, headers })).json();
    expect(p2).toEqual({ items: [expect.objectContaining({ watchedOn: '2026-10-03' })], nextCursor: null });
    const nov = (await app.inject({ method: 'GET', url: `/users/${ana.id}/diary?month=2026-11`, headers })).json();
    expect(nov.items).toHaveLength(3);
  });

  it('summarises what someone has watched', async () => {
    await log(ana, { ...ep(1, 1), rating: 8, review: 'Great pilot.' });
    await log(ana, { ...ep(1, 1), rating: 10, rewatch: true });
    await log(ana, { ...ep(1, 2), rating: 6 });
    const stats = (await app.inject({ method: 'GET', url: `/users/${ana.id}/stats`, headers: await as(null) })).json();
    expect(stats).toMatchObject({ episodes: 2, shows: 1, minutes: 135, reviews: 1, topShows: [{ showId, episodes: 2 }] });
    // Effective ratings only: episode 1 counts as a 10, not also an 8.
    expect(stats.ratings).toEqual([0, 0, 0, 0, 0, 1, 0, 0, 0, 1]);
  });
});

describe('reviews', () => {
  it('lists reviews for an episode and keeps spoiler reviews out of excerpts', async () => {
    await log(ana, { ...ep(1, 4), rating: 9, review: 'The final scene ||Amy remembers everything|| floored me.', reviewHasSpoilers: true });
    await log(ben, { ...ep(1, 4), rating: 7, review: 'Solid, slower than last week.' });
    const res = (await app.inject({ method: 'GET', url: `/reviews?showId=${showId}&season=1&episode=4`, headers: await as(null) })).json();
    expect(res.items).toHaveLength(2);
    const payloads = (await events()).filter((e) => e.type === 'episode.logged').map((e) => e.payload);
    expect(payloads[0].reviewExcerpt).toBeNull();
    expect(payloads.at(-1).reviewExcerpt).toBe('Solid, slower than last week.');
    expect(excerptOf('A ||secret|| here', false)).toBe('A ▒▒▒ here');
  });

  it('serves ranked reviews with a total to the AI overview', async () => {
    await log(ana, { ...ep(1, 4), review: 'Short.' });
    await log(ben, { ...ep(1, 4), review: 'A much longer review that actually says something about the episode and why it works.' });
    const res = (await app.inject({ method: 'GET', url: `/internal/reviews?showId=${showId}&limit=1`, headers: await as(null) })).json();
    expect(res.total).toBe(2);
    expect(res.items[0].userId).toBe(ben.id);
  });
});

describe('feed', () => {
  let consumer: EventConsumer;
  beforeEach(async () => {
    consumer = await startConsumers({ db: database.db, redis, logger: testLogger() });
  });
  afterEach(async () => {
    await consumer.stop();
  });

  it("shows activity from people you follow, and only theirs", async () => {
    const identity = new EventPublisher({ redis, producer: 'identity' });
    const discussion = new EventPublisher({ redis, producer: 'discussion' });
    const cleo = { id: randomUUID(), handle: 'cleo', role: 'member' as const };
    await identity.publish('user.followed', { followerId: ana.id, followeeId: ben.id });
    await log(ben, { ...ep(1, 2), rating: 7 });
    await log(cleo, { ...ep(1, 2), rating: 3 });
    await discussion.publish('post.created', {
      postId: randomUUID(),
      threadId: randomUUID(),
      parentId: null,
      showId,
      scope: 'episode',
      season: 1,
      episode: 2,
      authorId: ben.id,
      excerpt: 'That cold open!',
      threadPostCount: 1,
    });

    let feed: { verb: string; actorId: string }[] = [];
    for (let i = 0; i < 100 && feed.length < 2; i++) {
      await sleep(50);
      feed = (await app.inject({ method: 'GET', url: '/feed', headers: await as(ana) })).json().items;
    }
    expect(feed.map((a) => a.verb).sort()).toEqual(['logged', 'posted']);
    expect(feed.every((a) => a.actorId === ben.id)).toBe(true);
  });
});
