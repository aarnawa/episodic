import { EventPublisher } from '@episodic/events';
import { createDatabase, initMetrics, registry, ServiceClient, type App, type Redis } from '@episodic/service-kit';
import { metricValue, parseMetrics, testAuth } from '@episodic/service-kit/testing';
import { flushRedis, migratedDatabase, testLogger, testRedis, truncateSchema } from '@episodic/testkit';
import { checkSamples, loadMetricsCatalog } from '@episodic/testkit/metrics-catalog';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp as buildCatalog } from '../../catalog/src/app.ts';
import { createCaches } from '../../catalog/src/caches.ts';
import * as catalogSchema from '../../catalog/src/db/schema.ts';
import { FixtureProvider, fixtureShow } from '../../catalog/src/fixtures.ts';
import { buildApp as buildDiscussion } from '../../discussion/src/app.ts';
import * as discussionSchema from '../../discussion/src/db/schema.ts';
import { buildApp as buildIdentity } from '../../identity/src/app.ts';
import * as identitySchema from '../../identity/src/db/schema.ts';
import { buildApp as buildInsight } from '../../insight/src/app.ts';
import { createQueue } from '../../insight/src/background.ts';
import * as insightSchema from '../../insight/src/db/schema.ts';
import { DEFAULT_THRESHOLDS } from '../../insight/src/scopes.ts';
import { buildApp as buildJournal } from '../../journal/src/app.ts';
import * as journalSchema from '../../journal/src/db/schema.ts';
import { buildApp, finishedSeason, shield, type Upstreams } from '../src/app.ts';
import { LiveHub } from '../src/live.ts';
import { SESSION_COOKIE, Sessions } from '../src/sessions.ts';

/**
 * The gateway against the real services: every upstream runs in-process on its own port,
 * on real Postgres and Redis, so these tests cover the HTTP contracts between them too.
 */

const ORIGIN = 'http://localhost:3000';
const logger = testLogger();
const redis = testRedis(7);
const subscriber = redis.duplicate();
const provider = new FixtureProvider();
const schemas = ['identity', 'catalog', 'journal', 'discussion', 'insight'] as const;

let url: string;
let gateway: App;
let gatewayUrl: string;
let upstreams: Upstreams;
const upstreamApps: App[] = [];
const closers: (() => Promise<unknown>)[] = [];

const migrationsOf = (service: string) => fileURLToPath(new URL(`../../${service}/drizzle`, import.meta.url));
const listenLocal = async (app: App) => {
  await app.listen({ port: 0, host: '127.0.0.1' });
  return `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
};
const clientFor = (target: string, baseUrl: string) =>
  new ServiceClient({ target, baseUrl, auth: testAuth('gateway'), logger, timeoutMs: 2000 });

/** A URL nothing listens on: a server that was started, then closed. */
async function deadUrl(): Promise<string> {
  const { default: Fastify } = await import('fastify');
  const tmp = Fastify();
  await tmp.listen({ port: 0, host: '127.0.0.1' });
  const port = (tmp.server.address() as AddressInfo).port;
  await tmp.close();
  return `http://127.0.0.1:${port}`;
}

async function buildGateway(ups: Upstreams, redisClient: Redis = redis): Promise<App> {
  return buildApp({
    upstreams: ups,
    sessions: new Sessions(redisClient, 30),
    redis: redisClient,
    hub: new LiveHub(subscriber, logger),
    auth: testAuth('gateway'),
    logger,
    allowedOrigins: [ORIGIN],
    secureCookies: false,
    timeoutMs: 1500,
  });
}

beforeAll(async () => {
  initMetrics('gateway');
  for (const schema of schemas) url = await migratedDatabase({ schema, folder: migrationsOf(schema) });
  const db = <S extends Record<string, unknown>>(schema: S, name: string) => {
    const database = createDatabase({ url, schema, applicationName: `${name}-gateway-test` });
    closers.push(() => database.close());
    return database.db;
  };
  const events = (producer: string) => new EventPublisher({ redis, producer });
  const { queue, close } = createQueue(redis);
  closers.push(close);

  const apps = {
    identity: await buildIdentity({ db: db(identitySchema, 'identity'), events: events('identity'), auth: testAuth('identity'), logger }),
    catalog: await buildCatalog({
      db: db(catalogSchema, 'catalog'),
      events: events('catalog'),
      auth: testAuth('catalog'),
      logger,
      caches: createCaches(redis, true),
      provider,
    }),
    journal: await buildJournal({ db: db(journalSchema, 'journal'), events: events('journal'), auth: testAuth('journal'), logger }),
    discussion: await buildDiscussion({ db: db(discussionSchema, 'discussion'), events: events('discussion'), auth: testAuth('discussion'), logger }),
    insight: await buildInsight({ db: db(insightSchema, 'insight'), queue, auth: testAuth('insight'), logger, thresholds: DEFAULT_THRESHOLDS }),
  };
  const entries = await Promise.all(
    Object.entries(apps).map(async ([name, app]) => {
      upstreamApps.push(app);
      return [name, clientFor(name, await listenLocal(app))] as const;
    }),
  );
  upstreams = Object.fromEntries(entries) as unknown as Upstreams;
  gateway = await buildGateway(upstreams);
  gatewayUrl = await listenLocal(gateway);
});

afterAll(async () => {
  await gateway?.close();
  await Promise.all(upstreamApps.map((a) => a.close()));
  for (const close of closers) await close();
  subscriber.disconnect();
  redis.disconnect();
});

beforeEach(async () => {
  for (const schema of schemas) await truncateSchema(url, schema);
  await flushRedis(redis);
  provider.shows.clear();
  // Doc: two aired seasons of six. Soon: a show whose episodes haven't aired.
  provider.add(fixtureShow(1, 'Doc', '2025-01-06', [6, 6], -100));
  provider.add(fixtureShow(2, 'Soon', '2027-01-01', [4], 10));
});

// ---------- helpers ----------

interface Agent {
  cookie: string;
  user: { id: string; handle: string };
}

const as = (agent: Agent | null) => (agent ? { cookies: { [SESSION_COOKIE]: agent.cookie } } : {});
const get = (path: string, agent: Agent | null = null, app = gateway) => app.inject({ method: 'GET', url: path, ...as(agent) });
const send = (method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, agent: Agent | null, payload?: unknown, origin = ORIGIN) =>
  gateway.inject({ method, url: path, headers: origin ? { origin } : {}, ...as(agent), ...(payload === undefined ? {} : { payload: payload as object }) });

async function signUp(handle: string): Promise<Agent> {
  const res = await send('POST', '/v1/auth/register', null, {
    email: `${handle}@example.com`,
    handle,
    displayName: handle.toUpperCase(),
    password: 'correct horse battery',
  });
  expect(res.statusCode, res.body).toBe(201);
  const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE);
  return { cookie: cookie!.value, user: res.json().user };
}

async function importDoc(agent: Agent) {
  const res = await send('POST', '/v1/shows/import', agent, { tvmazeId: 1 });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().show as { id: string; slug: string };
}

async function episodeOf(slug: string, season: number, number: number, agent: Agent | null = null) {
  const res = await get(`/v1/pages/episode/${slug}/${season}/${number}`, agent);
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}

async function logEpisode(agent: Agent, slug: string, season: number, number: number, extra: Record<string, unknown> = {}) {
  const page = await episodeOf(slug, season, number, agent);
  return send('POST', '/v1/logs', agent, {
    showId: page.show.id,
    episodeId: page.episode.id,
    season,
    episode: number,
    ...extra,
  });
}

/** Read an SSE response until `predicate` matches a frame, or fail after `ms`. */
async function readUntil(res: Response, predicate: (frame: string) => boolean, ms = 5000): Promise<string[]> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const frames: string[] = [];
  let buffer = '';
  const deadline = Date.now() + ms;
  try {
    while (Date.now() < deadline) {
      const chunk = await Promise.race([reader.read(), sleep(deadline - Date.now()).then(() => null)]);
      if (!chunk || chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let cut: number;
      while ((cut = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        frames.push(frame);
        if (predicate(frame)) return frames;
      }
    }
    throw new Error(`no matching SSE frame within ${ms}ms; saw ${JSON.stringify(frames)}`);
  } finally {
    reader.releaseLock();
  }
}

// ---------- tests ----------

/** Limits count per clock minute, so a burst that straddles one would be counted in two halves. */
const clearOfWindowEdge = async () => {
  const left = 60_000 - (Date.now() % 60_000);
  if (left < 8_000) await sleep(left + 50);
};

describe('sessions', () => {
  it('signs people up and in with an httpOnly cookie, and out again', async () => {
    const before = await metricValue('gateway_sessions_created_total', { via: 'register' });
    const res = await send('POST', '/v1/auth/register', null, {
      email: 'Ana@Example.com',
      handle: 'ana',
      displayName: 'Ana',
      password: 'correct horse battery',
    });
    expect(res.statusCode).toBe(201);
    const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)!;
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(cookie.secure).toBeFalsy();
    expect(await metricValue('gateway_sessions_created_total', { via: 'register' })).toBe(before + 1);
    // The cookie is opaque: Redis holds a hash of it, never the id itself.
    expect(await redis.keys(`*${cookie.value}*`)).toEqual([]);

    const ana = { cookie: cookie.value, user: res.json().user };
    expect((await get('/v1/session', ana)).json()).toMatchObject({ user: { handle: 'ana', displayName: 'Ana' } });
    expect((await get('/v1/session')).json()).toEqual({ user: null });

    const out = await send('POST', '/v1/auth/logout', ana);
    expect(out.statusCode).toBe(200);
    expect((await get('/v1/session', ana)).json()).toEqual({ user: null });

    const wrong = await send('POST', '/v1/auth/login', null, { email: 'ana@example.com', password: 'not the password' });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.headers['content-type']).toContain('application/problem+json');
    expect(wrong.cookies).toEqual([]);

    const back = await send('POST', '/v1/auth/login', null, { email: 'ana@example.com', password: 'correct horse battery' });
    expect(back.statusCode).toBe(200);
    expect(back.cookies.find((c) => c.name === SESSION_COOKIE)?.value).not.toBe(cookie.value);
  });

  it('refuses writes from origins it does not know', async () => {
    const ana = await signUp('ana');
    const evil = await send('PATCH', '/v1/me', ana, { bio: 'pwned' }, 'https://evil.example');
    expect(evil.statusCode).toBe(403);
    expect((await get('/v1/session', ana)).json().user.bio).toBe('');

    const ok = await send('PATCH', '/v1/me', ana, { bio: 'Watching too much TV' });
    expect(ok.statusCode, ok.body).toBe(200);
    // Same-origin requests without an Origin header (older browsers, server-side calls) still work.
    const bare = await send('PATCH', '/v1/me', ana, { bio: 'Still watching' }, '');
    expect(bare.statusCode).toBe(200);
  });

  it('rate-limits sign-in attempts per address', async () => {
    await clearOfWindowEdge();
    const before = await metricValue('gateway_rate_limited_total', { bucket: 'auth' });
    const attempts = [];
    for (let i = 0; i < 11; i++) {
      attempts.push(await send('POST', '/v1/auth/login', null, { email: 'nobody@example.com', password: 'guess-guess' }));
    }
    expect(attempts.slice(0, 10).every((r) => r.statusCode === 401)).toBe(true);
    expect(attempts[10]!.statusCode).toBe(429);
    // The wait is what is really left of the window, so a client that obeys it gets in.
    const wait = Number(attempts[10]!.headers['retry-after']);
    expect(wait).toBeGreaterThanOrEqual(1);
    expect(wait).toBeLessThanOrEqual(60 - (Math.floor(Date.now() / 1000) % 60) + 1);
    expect(await metricValue('gateway_rate_limited_total', { bucket: 'auth' })).toBe(before + 1);
  });

  it('needs a session for writes', async () => {
    const res = await send('POST', '/v1/shows/import', null, { tvmazeId: 1 });
    expect(res.statusCode).toBe(401);
  });
});

describe('episode page and the spoiler shield', () => {
  it('shields episodes past your progress and opens them once you log', async () => {
    const ana = await signUp('ana');
    const { slug } = await importDoc(ana);

    const locksBefore = await metricValue('spoiler_shield_locks_total', { target: 'episode' });
    const anon = await episodeOf(slug, 1, 3);
    expect(anon).toMatchObject({
      episode: { season: 1, number: 3 },
      thread: { title: 'S01E03 discussion', scope: 'episode', postCount: 0 },
      overview: { state: 'insufficient', postsNeeded: 10, overview: null },
      me: null,
      spoiler: { locked: true, position: null },
      degraded: [],
    });
    expect(anon.seasonEpisodes).toHaveLength(6);
    expect(await metricValue('spoiler_shield_locks_total', { target: 'episode' })).toBe(locksBefore + 1);

    const logged = await logEpisode(ana, slug, 1, 3, { rating: 8 });
    expect(logged.statusCode, logged.body).toBe(201);

    const mine = await episodeOf(slug, 1, 3, ana);
    expect(mine.spoiler).toEqual({ locked: false, position: { season: 1, episode: 3 } });
    expect(mine.me.logs).toEqual([expect.objectContaining({ rating: 8, season: 1, episode: 3 })]);
    expect(mine.me.progress).toMatchObject({ season: 1, episode: 3 });

    const later = await episodeOf(slug, 2, 1, ana);
    expect(later.spoiler).toEqual({ locked: true, position: { season: 1, episode: 3 } });
  });

  it('only logs real, aired episodes and takes runtime from the catalog', async () => {
    const ana = await signUp('ana');
    const { slug } = await importDoc(ana);
    const page = await episodeOf(slug, 1, 2, ana);

    const mismatch = await send('POST', '/v1/logs', ana, { showId: page.show.id, episodeId: page.episode.id, season: 1, episode: 5 });
    expect(mismatch.statusCode).toBe(400);

    const soon = await send('POST', '/v1/shows/import', ana, { tvmazeId: 2 });
    const soonPage = await episodeOf(soon.json().show.slug, 1, 1, ana);
    const unaired = await send('POST', '/v1/logs', ana, { showId: soonPage.show.id, episodeId: soonPage.episode.id, season: 1, episode: 1 });
    expect(unaired.statusCode).toBe(400);
    expect(unaired.json().detail).toMatch(/aired/);

    const ok = await send('POST', '/v1/logs', ana, { showId: page.show.id, episodeId: page.episode.id, season: 1, episode: 2, runtime: 999 });
    expect(ok.statusCode, ok.body).toBe(201);
    // Watch time comes from the catalog's runtime, not from what the client sent.
    const profile = (await get('/v1/pages/user/ana')).json();
    expect(profile.stats).toMatchObject({ episodes: 1, minutes: 60 });
    expect(profile.diary).toEqual([expect.objectContaining({ episodeName: 'Doc 1x2', show: expect.objectContaining({ slug }) })]);
  });

  it('scopes the show overview to the seasons you have finished', async () => {
    const ana = await signUp('ana');
    const { slug } = await importDoc(ana);

    const anon = (await get(`/v1/pages/show/${slug}`)).json();
    expect(anon.overviewThroughSeason).toBe(2);
    expect(anon.episodes).toHaveLength(12);
    expect(anon.overview).toMatchObject({ state: 'insufficient' });

    await logEpisode(ana, slug, 1, 3);
    expect((await get(`/v1/pages/show/${slug}`, ana)).json()).toMatchObject({ overviewThroughSeason: null, overview: null });

    await logEpisode(ana, slug, 1, 6);
    expect((await get(`/v1/pages/show/${slug}`, ana)).json()).toMatchObject({ overviewThroughSeason: 1, progress: { season: 1, episode: 6 } });

    // "I'm caught up": progress can be set directly.
    const set = await send('PUT', `/v1/progress/${anon.show.id}`, ana, { season: 2, episode: 6 });
    expect(set.statusCode, set.body).toBe(200);
    expect((await get(`/v1/pages/show/${slug}`, ana)).json().overviewThroughSeason).toBe(2);
  });

  it('returns 404 for shows and episodes that do not exist', async () => {
    const ana = await signUp('ana');
    const { slug } = await importDoc(ana);
    expect((await get('/v1/pages/episode/nope/1/1')).statusCode).toBe(404);
    expect((await get(`/v1/pages/episode/${slug}/9/9`)).statusCode).toBe(404);
  });
});

describe('graceful degradation', () => {
  it('still renders a page when a non-essential service is down', async () => {
    const ana = await signUp('ana');
    const { slug } = await importDoc(ana);
    await logEpisode(ana, slug, 1, 1);

    const dead = await deadUrl();
    const partialGateway = await buildGateway({ ...upstreams, insight: clientFor('insight', dead), journal: clientFor('journal', dead) });
    try {
      const before = await metricValue('gateway_page_degraded_total', { page: 'episode', part: 'insight' });
      const res = await get(`/v1/pages/episode/${slug}/1/2`, ana, partialGateway);
      expect(res.statusCode, res.body).toBe(200);
      const page = res.json();
      expect(page.degraded.sort()).toEqual(['insight', 'journal']);
      expect(page.overview).toBeNull();
      expect(page.thread).toMatchObject({ title: 'S01E02 discussion' });
      // Without progress, the shield errs on the side of hiding.
      expect(page.spoiler.locked).toBe(true);
      expect(await metricValue('gateway_page_degraded_total', { page: 'episode', part: 'insight' })).toBe(before + 1);
    } finally {
      await partialGateway.close();
    }
  });

  it('fails clearly when the page’s core service is down', async () => {
    const partialGateway = await buildGateway({ ...upstreams, catalog: clientFor('catalog', await deadUrl()) });
    try {
      const res = await get('/v1/pages/episode/doc/1/1', null, partialGateway);
      expect(res.statusCode).toBeGreaterThanOrEqual(502);
      expect(res.headers['content-type']).toContain('application/problem+json');
    } finally {
      await partialGateway.close();
    }
  });
});

describe('discussion and live updates', () => {
  it('pushes new posts to listeners over SSE and measures delivery lag', async () => {
    const ana = await signUp('ana');
    const ben = await signUp('ben');
    const { slug } = await importDoc(ana);
    const { thread } = await episodeOf(slug, 1, 1);

    const lagBefore = await metricValue('sse_delivery_lag_seconds_count', { kind: 'post.created' });
    const controller = new AbortController();
    const live = await fetch(`${gatewayUrl}/v1/live?threads=${thread.id}`, { signal: controller.signal });
    expect(live.status).toBe(200);
    expect(live.headers.get('content-type')).toContain('text/event-stream');
    await readUntil(live, (f) => f.includes(': connected'));
    expect(await metricValue('sse_connections_active')).toBe(1);

    const posted = await send('POST', `/v1/threads/${thread.id}/posts`, ben, { body: 'That **cold open**! ||she knew all along||' });
    expect(posted.statusCode, posted.body).toBe(201);
    expect(posted.json()).toMatchObject({ author: { handle: 'ben', displayName: 'BEN' } });

    const frames = await readUntil(live, (f) => f.startsWith('event: post.created'));
    const message = JSON.parse(frames.at(-1)!.split('\ndata: ')[1]!);
    expect(message).toMatchObject({ kind: 'post.created', threadId: thread.id, postId: posted.json().id, authorId: ben.user.id });
    expect(await metricValue('sse_delivery_lag_seconds_count', { kind: 'post.created' })).toBe(lagBefore + 1);

    controller.abort();
    for (let i = 0; i < 50 && (await metricValue('sse_connections_active')) !== 0; i++) await sleep(20);
    expect(await metricValue('sse_connections_active')).toBe(0);

    const listing = (await get(`/v1/threads/${thread.id}/posts`, ana)).json();
    expect(listing.items).toEqual([
      expect.objectContaining({ author: expect.objectContaining({ handle: 'ben' }), html: expect.stringContaining('<span class="spoiler"') }),
    ]);
  });

  it('asks for something to listen to', async () => {
    const res = await fetch(`${gatewayUrl}/v1/live?threads=not-a-uuid`);
    expect(res.status).toBe(400);
  });

  it('resolves overview citations to posts and reviews with their authors', async () => {
    const ana = await signUp('ana');
    const ben = await signUp('ben');
    const { slug } = await importDoc(ana);
    const { thread } = await episodeOf(slug, 1, 1);
    const post = (await send('POST', `/v1/threads/${thread.id}/posts`, ben, { body: 'Best pilot in years.' })).json();
    const log = (await logEpisode(ana, slug, 1, 1, { rating: 9, review: 'Sharp, funny, sad.' })).json().log;
    const quiet = (await logEpisode(ana, slug, 1, 2, { rating: 6 })).json().log;

    const res = await get(`/v1/citations?ids=post:${post.id},review:${log.id},review:${quiet.id}`);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({
      posts: [{ id: post.id, author: { handle: 'ben' } }],
      reviews: [{ id: log.id, review: 'Sharp, funny, sad.', author: { handle: 'ana' } }],
    });
    expect((await get('/v1/citations?ids=bogus')).statusCode).toBe(400);
  });

  it('rate-limits posting per person', async () => {
    await clearOfWindowEdge();
    const ana = await signUp('ana');
    const { slug } = await importDoc(ana);
    const { thread } = await episodeOf(slug, 1, 1);
    const codes = [];
    for (let i = 0; i < 9; i++) codes.push((await send('POST', `/v1/threads/${thread.id}/posts`, ana, { body: `take ${i}` })).statusCode);
    expect(codes.slice(0, 8).every((c) => c === 201)).toBe(true);
    expect(codes[8]).toBe(429);
  });
});

describe('real-user monitoring', () => {
  it('records web vitals with bounded route labels', async () => {
    const lcp = { metric: 'LCP', route: '/shows/[show]' };
    const [lcpBefore, clsBefore] = await Promise.all([
      metricValue('rum_web_vital_seconds_count', lcp),
      metricValue('rum_cls_count', { route: 'other' }),
    ]);
    const res = await send('POST', '/v1/rum', null, {
      metrics: [
        { name: 'LCP', value: 1800, route: '/shows/[show]', rating: 'good' },
        { name: 'CLS', value: 0.04, route: '/some/unknown/path', rating: 'good' },
      ],
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(await metricValue('rum_web_vital_seconds_count', lcp)).toBe(lcpBefore + 1);
    expect(await metricValue('rum_web_vital_seconds_sum', lcp)).toBeGreaterThanOrEqual(1.8);
    expect(await metricValue('rum_cls_count', { route: 'other' })).toBe(clsBefore + 1);
  });
});

describe('shield rules', () => {
  const show = {
    seasons: [
      { number: 1, episodeCount: 6, airedCount: 6 },
      { number: 2, episodeCount: 6, airedCount: 3 },
    ],
  } as Parameters<typeof finishedSeason>[0];

  it('locks anything past your position, and everything when you have none', () => {
    expect(shield(null, { season: 1, episode: 1 }).locked).toBe(true);
    expect(shield({ season: 1, episode: 3 }, { season: 1, episode: 3 }).locked).toBe(false);
    expect(shield({ season: 1, episode: 3 }, { season: 1, episode: 4 }).locked).toBe(true);
    expect(shield({ season: 2, episode: 1 }, { season: 1, episode: 6 }).locked).toBe(false);
  });

  it('works out the last finished season', () => {
    const at = (season: number, episode: number) => ({ showId: 'x', season, episode, updatedAt: '' });
    expect(finishedSeason(show, null)).toBe(2); // logged out: everything aired
    expect(finishedSeason(show, at(1, 5))).toBeNull();
    expect(finishedSeason(show, at(1, 6))).toBe(1);
    expect(finishedSeason(show, at(2, 2))).toBe(1);
    expect(finishedSeason(show, at(2, 3))).toBe(2); // caught up with what has aired
  });
});

// Runs last: by now every service has handled real traffic through the gateway.
describe('metric contract', () => {
  it('exports only catalogued metrics, with declared labels and allowed values', async () => {
    const samples = parseMetrics(await registry.metrics());
    expect(checkSamples(loadMetricsCatalog(), samples)).toEqual([]);

    const exported = new Set(samples.map((s) => s.name.replace(/_(bucket|sum|count)$/, '')));
    for (const name of [
      'http_server_requests_total',
      'http_server_request_duration_seconds',
      'upstream_request_duration_seconds',
      'db_query_duration_seconds',
      'redis_command_duration_seconds',
      'cache_requests_total',
      'events_published_total',
      'sse_delivery_lag_seconds',
      'gateway_page_degraded_total',
      'gateway_rate_limited_total',
      'spoiler_shield_locks_total',
      'identity_credential_checks_total',
      'catalog_imports_total',
      'journal_logs_total',
      'discussion_posts_total',
      'rum_web_vital_seconds',
    ]) {
      expect(exported, name).toContain(name);
    }
  });
});
