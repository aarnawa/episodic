import { EventPublisher } from '@episodic/events';
import { createDatabase, initMetrics, type App } from '@episodic/service-kit';
import { bearer, metricValue, testAuth } from '@episodic/service-kit/testing';
import { flushRedis, migratedDatabase, testLogger, testRedis, truncateSchema } from '@episodic/testkit';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.ts';
import { startBackground } from '../src/background.ts';
import { createCaches } from '../src/caches.ts';
import * as schema from '../src/db/schema.ts';
import { fixtureShow as fakeShow, FixtureProvider } from '../src/fixtures.ts';
import { htmlToText } from '../src/provider.ts';
import { applyRatingChange } from '../src/ratings.ts';

let app: App;
let url: string;
let database: ReturnType<typeof createDatabase<typeof schema>>;
const redis = testRedis(3);
const provider = new FixtureProvider();
const caches = createCaches(redis, true);
const events = new EventPublisher({ redis, producer: 'catalog' });
const user = { id: randomUUID(), handle: 'ana', role: 'member' as const };

const get = async (path: string) => app.inject({ method: 'GET', url: path, headers: await bearer(null) });
const importVia = async (tvmazeId: number) =>
  app.inject({ method: 'POST', url: '/shows/import', headers: await bearer(user), payload: { tvmazeId } });

beforeAll(async () => {
  initMetrics('catalog');
  url = await migratedDatabase({ schema: 'catalog', folder: fileURLToPath(new URL('../drizzle', import.meta.url)) });
  database = createDatabase({ url, schema, applicationName: 'catalog-test' });
  app = await buildApp({ db: database.db, events, auth: testAuth('catalog'), logger: testLogger(), caches, provider });
});

afterAll(async () => {
  await app.close();
  await database.close();
  redis.disconnect();
});

beforeEach(async () => {
  await truncateSchema(url, 'catalog');
  await flushRedis(redis);
  provider.shows.clear();
  provider.failSearch = false;
  provider.slowSearchMs = 0;
  provider.searches = 0;
  provider.add(fakeShow(1, 'Doc', '2025-01-06', [13, 15], -150));
  provider.add(fakeShow(2, 'Yellowjackets', '2021-11-14', [10, 9], -1500));
  provider.add(fakeShow(3, 'Doc', '2008-09-01', [3], -6000));
});

describe('import', () => {
  it('imports a show with its episodes and announces it', async () => {
    const res = await importVia(1);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ created: true, show: { slug: 'doc', name: 'Doc', rating: { average: null, count: 0 } } });

    const [entry] = (await redis.xrange('ev:catalog', '-', '+')) as [string, string[]][];
    const event = JSON.parse(entry![1][1]!);
    expect(event).toMatchObject({ type: 'show.imported', payload: { slug: 'doc', created: true } });
    expect(event.payload.episodes).toHaveLength(28);
  });

  it('refreshes instead of duplicating, keeping the slug', async () => {
    await importVia(1);
    provider.add({ ...provider.shows.get(1)!, status: 'Ended' });
    const again = await importVia(1);
    expect(again.json()).toMatchObject({ created: false, show: { slug: 'doc', status: 'Ended' } });
    const episodes = (await get('/shows/doc/episodes')).json().items;
    expect(episodes).toHaveLength(28);
  });

  it('gives same-named shows distinct slugs', async () => {
    await importVia(1);
    const other = await importVia(3);
    expect(other.json().show.slug).toBe('doc-2008');
  });

  it('runs concurrent imports of one show once', async () => {
    const [a, b] = await Promise.all([importVia(2), importVia(2)]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect((await redis.xrange('ev:catalog', '-', '+')).length).toBe(1);
  });

  it('returns 404 for shows the source does not have', async () => {
    const res = await importVia(999);
    expect(res.statusCode).toBe(404);
  });
});

describe('reads', () => {
  beforeEach(async () => {
    for (const id of [1, 2]) {
      const res = await importVia(id);
      expect(res.statusCode, res.body).toBe(200);
    }
  });

  it('serves a show by slug or id with seasons, latest and next episode', async () => {
    const res = await get('/shows/doc');
    expect(res.statusCode, res.body).toBe(200);
    const bySlug = res.json();
    expect(bySlug.seasons).toEqual([
      expect.objectContaining({ number: 1, episodeCount: 13, airedCount: 13 }),
      expect.objectContaining({ number: 2, episodeCount: 15 }),
    ]);
    expect(bySlug.latestEpisode).not.toBeNull();
    expect(bySlug.sourceUrl).toBe('https://www.tvmaze.com/shows/1');
    const byId = await get(`/shows/${bySlug.id}`);
    expect(byId.json().name).toBe('Doc');
    expect((await get('/shows/nope')).statusCode).toBe(404);
  });

  it('marks unaired episodes', async () => {
    // Doc airs weekly from 143 days ago, so season 2 is partway through.
    const s2 = (await get('/shows/doc/episodes?season=2')).json().items as { aired: boolean }[];
    expect(s2.some((e) => e.aired)).toBe(true);
    expect(s2.some((e) => !e.aired)).toBe(true);
    const show = (await get('/shows/doc')).json();
    expect(show.nextEpisode).toMatchObject({ season: 2 });
  });

  it('finds stored shows by prefix and typo, and suggests ones not stored yet', async () => {
    const yellow = (await get('/shows/search?q=yellowjackts')).json();
    expect(yellow.items[0]).toMatchObject({ slug: 'yellowjackets' });

    const doc = (await get('/shows/search?q=doc')).json();
    expect(doc.items.map((s: { slug: string }) => s.slug)).toEqual(['doc']);
    // TVmaze also has the 2008 "Doc", which is not stored yet.
    expect(doc.remote).toEqual([expect.objectContaining({ tvmazeId: 3 })]);
  });

  it('still answers search when TVmaze is down', async () => {
    provider.failSearch = true;
    const res = await get('/shows/search?q=doc');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ items: [expect.objectContaining({ slug: 'doc' })], remote: [] });
  });

  it('answers search without suggestions when TVmaze is slow, and keeps the late answer', async () => {
    provider.slowSearchMs = 2200;
    const started = Date.now();
    const res = await get('/shows/search?q=doc');
    expect(Date.now() - started).toBeLessThan(2100);
    expect(res.json()).toMatchObject({ items: [expect.objectContaining({ slug: 'doc' })], remote: [] });

    await vi.waitFor(async () => expect(await redis.exists('cache:catalog-remote-search:doc')).toBe(1), { timeout: 4000 });
    expect((await get('/shows/search?q=doc')).json().remote).toEqual([expect.objectContaining({ tvmazeId: 3 })]);
    expect(provider.searches).toBe(1);
  });

  it('serves one episode with an empty histogram', async () => {
    const res = (await get('/shows/doc/episodes/1/9')).json();
    expect(res.show.slug).toBe('doc');
    expect(res.episode).toMatchObject({ season: 1, number: 9, histogram: Array(10).fill(0), aired: true });
    expect((await get('/shows/doc/episodes/9/9')).statusCode).toBe(404);
  });

  it('lists recently aired episodes, optionally for some shows', async () => {
    const all = (await get('/episodes/recent?hours=336')).json().items;
    expect(all.length).toBeGreaterThan(0);
    const doc = (await get('/shows/doc')).json();
    const only = (await get(`/episodes/recent?hours=336&showIds=${doc.id}`)).json().items;
    expect(only.every((i: { show: { id: string } }) => i.show.id === doc.id)).toBe(true);
  });

  it('caches show reads and counts hits', async () => {
    const before = await metricValue('cache_requests_total', { cache: 'catalog-show', result: 'hit' });
    await get('/shows/doc');
    await get('/shows/doc');
    expect(await metricValue('cache_requests_total', { cache: 'catalog-show', result: 'hit' })).toBeGreaterThan(before);
  });
});

describe('rating aggregates', () => {
  it('applies each rating event exactly once', async () => {
    await importVia(1);
    const ep = (await get('/shows/doc/episodes/1/1')).json().episode;
    const eventId = randomUUID();
    const change = { eventId, showId: ep.showId, episodeId: ep.id, add: 8, remove: null };
    expect(await applyRatingChange(database.db, change)).toBe(true);
    expect(await applyRatingChange(database.db, change)).toBe(false);
    await applyRatingChange(database.db, { ...change, eventId: randomUUID(), add: 10, remove: 8 });
    await caches.episode.invalidate(`${ep.showId}:1:1`);
    const after = (await get('/shows/doc/episodes/1/1')).json().episode;
    expect(after.rating).toEqual({ average: 10, count: 1 });
    expect(after.histogram[9]).toBe(1);
    expect(after.histogram[7]).toBe(0);
  });

  it('updates from journal events through the worker and refreshes the cache', async () => {
    await importVia(1);
    const ep = (await get('/shows/doc/episodes/1/2')).json().episode; // now cached
    const stop = await startBackground({
      db: database.db,
      provider,
      events,
      caches,
      logger: testLogger(),
      redis,
      syncIntervalMinutes: 360,
    });
    try {
      const journal = new EventPublisher({ redis, producer: 'journal' });
      const base = { userId: user.id, episodeId: ep.id, showId: ep.showId, season: 1, episode: 2, liked: false, hasReview: false, reviewExcerpt: null };
      await journal.publish('episode.logged', { ...base, logId: randomUUID(), rating: 6, previousRating: null });
      await journal.publish('episode.logged', { ...base, logId: randomUUID(), userId: randomUUID(), rating: 9, previousRating: null });
      let rating = { average: null as number | null, count: 0 };
      for (let i = 0; i < 100 && rating.count < 2; i++) {
        await sleep(50);
        rating = (await get('/shows/doc/episodes/1/2')).json().episode.rating;
      }
      expect(rating).toEqual({ average: 7.5, count: 2 });
      expect((await get('/shows/doc')).json().rating).toEqual({ average: 7.5, count: 2 });
    } finally {
      await stop();
    }
  });
});

describe('provider helpers', () => {
  it('turns TVmaze HTML summaries into plain paragraphs', () => {
    expect(htmlToText('<p><b>Doc</b> follows Amy &amp; her team.</p><p>Second&#39;s here.</p>')).toBe(
      "Doc follows Amy & her team.\n\nSecond's here.",
    );
    expect(htmlToText('')).toBeNull();
  });
});
