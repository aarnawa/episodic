import { EventPublisher } from '@episodic/events';
import { createDatabase, initMetrics, type App } from '@episodic/service-kit';
import { bearer, metricValue, testAuth } from '@episodic/service-kit/testing';
import { flushRedis, migratedDatabase, testLogger, testRedis, truncateSchema } from '@episodic/testkit';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { startConsumers } from '../src/consumers.ts';
import * as schema from '../src/db/schema.ts';
import { excerpt, renderPost } from '../src/render.ts';

let app: App;
let url: string;
let database: ReturnType<typeof createDatabase<typeof schema>>;
const redis = testRedis(5);
const user = (handle: string, role: 'member' | 'admin' = 'member') => ({ id: randomUUID(), handle, role });
const ana = user('ana');
const ben = user('ben');
const cleo = user('cleo');
const showId = randomUUID();

type U = ReturnType<typeof user> | null;
const call = async (as: U, method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: unknown) =>
  app.inject({ method, url: path, headers: await bearer(as), ...(payload ? { payload: payload as object } : {}) });
const episodeThread = async (season = 1, episode = 1) => (await call(null, 'GET', `/threads/episode/${showId}/${season}/${episode}`)).json();
const post = async (as: U, threadId: string, body: string, extra: Record<string, unknown> = {}) =>
  (await call(as, 'POST', `/threads/${threadId}/posts`, { body, ...extra })).json();
const streamTypes = async () =>
  ((await redis.xrange('ev:discussion', '-', '+')) as [string, string[]][]).map(([, f]) => JSON.parse(f[1]!).type as string);

beforeAll(async () => {
  initMetrics('discussion');
  url = await migratedDatabase({ schema: 'discussion', folder: fileURLToPath(new URL('../drizzle', import.meta.url)) });
  database = createDatabase({ url, schema, applicationName: 'discussion-test' });
  app = await buildApp({
    db: database.db,
    events: new EventPublisher({ redis, producer: 'discussion' }),
    auth: testAuth('discussion'),
    logger: testLogger(),
    autoHideReports: 2,
  });
});

afterAll(async () => {
  await app.close();
  await database.close();
  redis.disconnect();
});

beforeEach(async () => {
  await truncateSchema(url, 'discussion');
  await flushRedis(redis);
});

describe('rendering', () => {
  it('escapes HTML and renders the supported markup', () => {
    expect(renderPost('<script>alert(1)</script> **bold** *it* `<b>code</b>`')).toBe(
      '<p>&lt;script&gt;alert(1)&lt;/script&gt; <strong>bold</strong> <em>it</em> <code>&lt;b&gt;code&lt;/b&gt;</code></p>',
    );
    expect(renderPost('> quoted\n> more\n\nreply ||Amy lives||')).toBe(
      '<blockquote><p>quoted<br>more</p></blockquote><p>reply <span class="spoiler" data-spoiler="">Amy lives</span></p>',
    );
  });

  it('links only https URLs, never javascript: or attribute breakouts', () => {
    expect(renderPost('see https://example.com/a?b=1&c=2.')).toContain(
      '<a href="https://example.com/a?b=1&amp;c=2" rel="nofollow ugc noopener noreferrer" target="_blank">',
    );
    expect(renderPost('javascript:alert(1)')).toBe('<p>javascript:alert(1)</p>');
    expect(renderPost('https://x.com/"onmouseover="alert(1)')).not.toContain('" onmouseover');
  });

  it('masks spoilers in excerpts', () => {
    expect(excerpt('So ||he dies|| at the end, **wow**')).toBe('So ▒▒▒ at the end, wow');
  });
});

describe('threads and posts', () => {
  it('creates an episode thread once, on first visit', async () => {
    const [a, b] = await Promise.all([episodeThread(1, 9), episodeThread(1, 9)]);
    expect(a.id).toBe(b.id);
    expect(a).toMatchObject({ title: 'S01E09 discussion', kind: 'main', postCount: 0 });
    expect((await streamTypes()).filter((t) => t === 'thread.created')).toHaveLength(1);
  });

  it('nests replies two levels deep and counts them', async () => {
    const thread = await episodeThread();
    const top = await post(ana, thread.id, 'What a pilot');
    const r1 = await post(ben, thread.id, 'Agreed', { parentId: top.id });
    const r2 = await post(cleo, thread.id, 'Same', { parentId: r1.id });
    const r3 = await post(ana, thread.id, 'Deeper', { parentId: r2.id });
    expect([top.depth, r1.depth, r2.depth, r3.depth]).toEqual([0, 1, 2, 2]);
    expect(r3.parentId).toBe(r1.id);

    const page = (await call(ana, 'GET', `/threads/${thread.id}/posts`)).json();
    expect(page.items).toHaveLength(1);
    expect(page.items[0].replies[0].replies.map((p: { body: string }) => p.body)).toEqual(['Same', 'Deeper']);
    expect((await call(null, 'GET', `/threads/${thread.id}`)).json().postCount).toBe(4);
  });

  it('announces posts on the event stream and the live channel', async () => {
    const thread = await episodeThread();
    const sub = testRedis(5);
    const messages: unknown[] = [];
    await sub.subscribe(`live:thread:${thread.id}`);
    sub.on('message', (_c, m) => messages.push(JSON.parse(m)));
    const before = await metricValue('discussion_posts_total', { scope: 'episode' });
    const p = await post(ana, thread.id, 'Live ||spoiler|| test');
    for (let i = 0; i < 40 && !messages.length; i++) await sleep(25);
    expect(messages).toEqual([expect.objectContaining({ kind: 'post.created', postId: p.id, threadId: thread.id })]);
    const [entry] = ((await redis.xrange('ev:discussion', '-', '+')) as [string, string[]][]).filter(([, f]) =>
      f[1]!.includes('post.created'),
    );
    expect(JSON.parse(entry![1][1]!).payload).toMatchObject({ excerpt: 'Live ▒▒▒ test', threadPostCount: 1, season: 1, episode: 1 });
    expect(await metricValue('discussion_posts_total', { scope: 'episode' })).toBe(before + 1);
    sub.disconnect();
  });

  it('sorts top, new and controversial', async () => {
    const thread = await episodeThread();
    const a = await post(ana, thread.id, 'first');
    const b = await post(ben, thread.id, 'second');
    const c = await post(cleo, thread.id, 'third');
    await call(ben, 'PUT', `/posts/${a.id}/vote`, { value: 1 });
    await call(cleo, 'PUT', `/posts/${a.id}/vote`, { value: 1 });
    await call(ana, 'PUT', `/posts/${b.id}/vote`, { value: 1 });
    await call(cleo, 'PUT', `/posts/${b.id}/vote`, { value: -1 });
    const order = async (sort: string) =>
      (await call(ana, 'GET', `/threads/${thread.id}/posts?sort=${sort}`)).json().items.map((p: { id: string }) => p.id);
    expect(await order('top')).toEqual([a.id, c.id, b.id]);
    expect(await order('new')).toEqual([c.id, b.id, a.id]);
    expect((await order('controversial'))[0]).toBe(b.id);
  });

  it('pages top-level posts', async () => {
    const thread = await episodeThread();
    for (let i = 0; i < 5; i++) await post(ana, thread.id, `post ${i}`);
    const p1 = (await call(null, 'GET', `/threads/${thread.id}/posts?sort=new&limit=3`)).json();
    const p2 = (await call(null, 'GET', `/threads/${thread.id}/posts?sort=new&limit=3&cursor=${p1.nextCursor}`)).json();
    expect(p1.items).toHaveLength(3);
    expect(p2).toMatchObject({ nextCursor: null });
    expect(p2.items.map((p: { body: string }) => p.body)).toEqual(['post 1', 'post 0']);
  });
});

describe('votes, deletes and moderation', () => {
  it('scores votes, remembers mine, and refuses self-votes', async () => {
    const thread = await episodeThread();
    const p = await post(ana, thread.id, 'vote on me');
    expect((await call(ana, 'PUT', `/posts/${p.id}/vote`, { value: 1 })).statusCode).toBe(409);
    expect((await call(ben, 'PUT', `/posts/${p.id}/vote`, { value: 1 })).json()).toEqual({ score: 1, myVote: 1 });
    expect((await call(ben, 'PUT', `/posts/${p.id}/vote`, { value: -1 })).json()).toEqual({ score: -1, myVote: -1 });
    expect((await call(ben, 'PUT', `/posts/${p.id}/vote`, { value: 0 })).json()).toEqual({ score: 0, myVote: 0 });
    await call(ben, 'PUT', `/posts/${p.id}/vote`, { value: 1 });
    const mine = (await call(ben, 'GET', `/threads/${thread.id}/posts`)).json().items[0];
    expect(mine).toMatchObject({ score: 1, myVote: 1 });
  });

  it('keeps a deleted post as a placeholder while it has replies', async () => {
    const thread = await episodeThread();
    const lonely = await post(ana, thread.id, 'delete me');
    const parent = await post(ana, thread.id, 'delete me too');
    await post(ben, thread.id, 'a reply', { parentId: parent.id });
    expect((await call(ben, 'DELETE', `/posts/${lonely.id}`)).statusCode).toBe(404);
    await call(ana, 'DELETE', `/posts/${lonely.id}`);
    await call(ana, 'DELETE', `/posts/${parent.id}`);
    const items = (await call(null, 'GET', `/threads/${thread.id}/posts`)).json().items;
    expect(items).toEqual([expect.objectContaining({ id: parent.id, state: 'deleted', body: '', html: '' })]);
    expect(items[0].replies).toHaveLength(1);
    expect((await call(null, 'GET', `/threads/${thread.id}`)).json().postCount).toBe(1);
  });

  it('hides a post after enough distinct reports', async () => {
    const thread = await episodeThread();
    const p = await post(ana, thread.id, 'spoilery');
    await call(ben, 'POST', `/posts/${p.id}/report`, { reason: 'spoiler' });
    await call(ben, 'POST', `/posts/${p.id}/report`, { reason: 'spoiler' }); // same person: counts once
    expect((await call(null, 'GET', `/posts?ids=${p.id}`)).json().items[0].state).toBe('visible');
    await call(cleo, 'POST', `/posts/${p.id}/report`, { reason: 'abuse' });
    expect((await call(null, 'GET', `/posts?ids=${p.id}`)).json().items[0]).toMatchObject({ state: 'hidden', body: '' });
  });

  it('lets only admins hide posts', async () => {
    const thread = await episodeThread();
    const p = await post(ana, thread.id, 'hmm');
    expect((await call(ben, 'POST', `/posts/${p.id}/hide`)).statusCode).toBe(403);
    expect((await call(user('mod', 'admin'), 'POST', `/posts/${p.id}/hide`)).statusCode).toBe(200);
  });
});

describe('scopes for other services', () => {
  it('ranks trending threads by recent posts', async () => {
    const quiet = await episodeThread(1, 1);
    const busy = await episodeThread(1, 2);
    await post(ana, quiet.id, 'one');
    for (const who of [ana, ben, cleo]) await post(who, busy.id, 'busy');
    const items = (await call(null, 'GET', '/threads/trending')).json().items;
    expect(items.map((t: { thread: { id: string }; recentPosts: number }) => [t.thread.id, t.recentPosts])).toEqual([
      [busy.id, 3],
      [quiet.id, 1],
    ]);
  });

  it('serves posts within a spoiler scope to the AI overview', async () => {
    const e1 = await episodeThread(1, 1);
    const e5 = await episodeThread(1, 5);
    const s2 = await episodeThread(2, 1);
    const general = (await call(ana, 'POST', '/threads', { showId, title: 'Theories', body: 'General thoughts' })).json().thread;
    await post(ana, e1.id, 'early');
    await post(ben, e1.id, 'early but knows more', { mentionsLater: true });
    await post(ana, e5.id, 'mid season');
    await post(ana, s2.id, 'season two');
    const through = (await call(null, 'GET', `/internal/posts?showId=${showId}&throughSeason=1&throughEpisode=3`)).json();
    expect(through.items.map((p: { body: string }) => p.body)).toEqual(['early']);
    const episode = (await call(null, 'GET', `/internal/posts?showId=${showId}&season=1&episode=5`)).json();
    expect(episode).toMatchObject({ total: 1, items: [{ body: 'mid season', season: 1, episode: 5 }] });
    const everything = (await call(null, 'GET', `/internal/posts?showId=${showId}`)).json();
    expect(everything.total).toBe(5);
    expect(general.scope).toBe('show');
  });

  it('sets up main threads when a show is imported', async () => {
    const consumer = await startConsumers({ db: database.db, redis, logger: testLogger() });
    try {
      const catalog = new EventPublisher({ redis, producer: 'catalog' });
      const eps = [1, 2, 3].map((n) => ({ id: randomUUID(), season: 1, number: n }));
      await catalog.publish('show.imported', { showId, slug: 'doc', created: true, episodes: eps });
      let count = 0;
      for (let i = 0; i < 100 && count < 5; i++) {
        await sleep(50);
        count = (await database.db.select().from(schema.threads)).length;
      }
      expect(count).toBe(5); // show + season 1 + three episodes
      const thread = await episodeThread(1, 2);
      expect(thread.title).toBe('S01E02 discussion');
    } finally {
      await consumer.stop();
    }
  });
});
