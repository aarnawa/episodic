import {
  catalogRoutes as catalog,
  comparePosition,
  discussionRoutes as discussion,
  gatewayRoutes as g,
  identityRoutes as identity,
  insightRoutes as insight,
  journalRoutes as journal,
  type Activity,
  type ActivityView,
  type AuthUser,
  type ClientArgs,
  type EpisodeSummary,
  type LogEntry,
  type Position,
  type PostNode,
  type PostNodeView,
  type Progress,
  type ResponseOf,
  type RouteSpec,
  type Show,
  type ShowSummary,
  type Spoiler,
  type UserLite,
} from '@episodic/contracts';
import cookie from '@fastify/cookie';
import {
  badRequest,
  createServer,
  forbidden,
  partial,
  route,
  type App,
  type InternalAuth,
  type Logger,
  type ReadinessCheck,
  type Redis,
  type ServiceClient,
} from '@episodic/service-kit';
import type { FastifyRequest } from 'fastify';
import { registerLiveRoute, type LiveHub } from './live.ts';
import { layoutShift, pageDegraded, sessionsCreated, spoilerReveals, webVitals } from './metrics.ts';
import { enforce, LIMITS } from './ratelimit.ts';
import { SESSION_COOKIE, type Sessions } from './sessions.ts';

export interface Upstreams {
  identity: ServiceClient;
  catalog: ServiceClient;
  journal: ServiceClient;
  discussion: ServiceClient;
  insight: ServiceClient;
}

export interface Deps {
  upstreams: Upstreams;
  sessions: Sessions;
  redis: Redis;
  hub: LiveHub;
  auth: InternalAuth;
  logger: Logger;
  allowedOrigins: string[];
  secureCookies: boolean;
  timeoutMs: number;
  readiness?: ReadinessCheck[];
}

type Part = 'catalog' | 'discussion' | 'journal' | 'insight' | 'identity';

/** Page templates the web app reports vitals for; anything else is "other" (bounded labels). */
const RUM_ROUTES = new Set(['/', '/shows', '/shows/[show]', '/shows/[show]/[season]/[episode]', '/u/[handle]', '/search', '/signin', '/signup', '/diary']);

const UNKNOWN_AUTHOR = (id: string): UserLite => ({ id, handle: 'unknown', displayName: 'Someone', avatarHue: 0 });

/** Whether a reader at `position` should see `target` face-down. No position = nothing watched yet. */
export function shield(progress: Progress | Position | null | undefined, target: Position): Spoiler {
  const position = progress ? { season: progress.season, episode: progress.episode } : null;
  return { locked: !position || comparePosition(position, target) < 0, position };
}

/** The last season a reader has finished, which is how far the show overview may reach for them. */
export function finishedSeason(show: Show, progress: Progress | null): number | null {
  if (!progress) {
    const aired = show.seasons.filter((s) => s.airedCount > 0);
    return aired.at(-1)?.number ?? null;
  }
  const season = show.seasons.find((s) => s.number === progress.season);
  const done = season && progress.episode >= Math.max(1, season.airedCount) ? progress.season : progress.season - 1;
  return done >= 1 ? done : null;
}

export async function buildApp(deps: Deps): Promise<App> {
  const { upstreams: up, sessions, redis, logger } = deps;
  const app = await createServer({ name: 'gateway', logger, auth: deps.auth, readiness: deps.readiness, publicPrefix: '/v1' });
  await app.register(cookie);
  const allowed = new Set(deps.allowedOrigins);

  // Who is calling: the session cookie becomes the user every upstream call carries.
  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/v1/')) return;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.origin;
      if (origin && !allowed.has(origin)) throw forbidden('This request came from a site we don’t recognise.');
    }
    const user = await sessions.get(req.cookies[SESSION_COOKIE]).catch(() => null);
    req.identity = { caller: 'web', user };
  });

  const call = <R extends RouteSpec>(
    client: ServiceClient,
    spec: R,
    args: ClientArgs<R>,
    req: FastifyRequest,
    user: AuthUser | null = req.identity?.user ?? null,
    timeoutMs = deps.timeoutMs,
  ): Promise<ResponseOf<R>> => client.call(spec, args, { user, requestId: req.id, timeoutMs });

  const setSession = async (reply: Parameters<Parameters<typeof route>[2]>[0]['reply'], user: AuthUser) => {
    const id = await sessions.create(user);
    reply.setCookie(SESSION_COOKIE, id, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: deps.secureCookies,
      maxAge: sessions.ttlSeconds,
    });
  };

  const clientIp = (req: FastifyRequest) => req.ip;

  /** UserLite for each id; unknown or unavailable users get a neutral placeholder. */
  const authorsFor = async (ids: string[], req: FastifyRequest, degraded?: Set<string>) => {
    const unique = [...new Set(ids)];
    const map = new Map<string, UserLite>();
    if (!unique.length) return map;
    const res = await partial(
      'identity',
      degraded ?? new Set(),
      () => call(up.identity, identity.many, { query: { ids: unique.join(',') } }, req),
      { items: [] as UserLite[] },
      logger,
    );
    for (const u of res.items) map.set(u.id, u);
    return map;
  };

  const showsFor = async (ids: string[], req: FastifyRequest, degraded: Set<string>) => {
    const unique = [...new Set(ids)];
    const map = new Map<string, ShowSummary>();
    if (!unique.length) return map;
    const res = await partial('catalog', degraded, () => call(up.catalog, catalog.showsByIds, { query: { ids: unique.join(',') } }, req), {
      items: [] as ShowSummary[],
    });
    for (const s of res.items) map.set(s.id, s);
    return map;
  };

  const progressFor = async (req: FastifyRequest, degraded: Set<string>, showIds?: string[]) => {
    const map = new Map<string, Progress>();
    if (!req.identity?.user) return map;
    const res = await partial(
      'journal',
      degraded,
      () => call(up.journal, journal.progress, { query: showIds ? { showIds: showIds.join(',') } : {} }, req),
      { items: [] as Progress[] },
      logger,
    );
    for (const p of res.items) map.set(p.showId, p);
    return map;
  };

  const withAuthors = async (nodes: PostNode[], req: FastifyRequest): Promise<PostNodeView[]> => {
    const ids: string[] = [];
    const walk = (list: PostNode[]) => list.forEach((n) => (ids.push(n.authorId), walk(n.replies)));
    walk(nodes);
    const authors = await authorsFor(ids, req);
    const attach = (list: PostNode[]): PostNodeView[] =>
      list.map((n) => ({ ...n, author: authors.get(n.authorId) ?? UNKNOWN_AUTHOR(n.authorId), replies: attach(n.replies) }));
    return attach(nodes);
  };

  const activityViews = async (items: Activity[], req: FastifyRequest, degraded: Set<string>): Promise<ActivityView[]> => {
    const [actors, shows] = await Promise.all([
      authorsFor(items.map((a) => a.actorId), req, degraded),
      showsFor(items.flatMap((a) => (a.showId ? [a.showId] : [])), req, degraded),
    ]);
    return items.map((a) => ({
      ...a,
      actor: actors.get(a.actorId) ?? UNKNOWN_AUTHOR(a.actorId),
      show: a.showId ? (shows.get(a.showId) ?? null) : null,
    }));
  };

  const reviewViews = async (items: LogEntry[], req: FastifyRequest) => {
    const authors = await authorsFor(items.map((r) => r.userId), req);
    return items.map((r) => ({ ...r, author: authors.get(r.userId) ?? UNKNOWN_AUTHOR(r.userId) }));
  };

  const finish = (page: string, degraded: Set<string>) => {
    for (const part of degraded) pageDegraded.inc({ page, part });
    return [...degraded] as Part[];
  };

  // ---------- Session ----------

  route(app, g.session, async ({ req, user }) => {
    if (!user) return { user: null };
    const me = await call(up.identity, identity.me, {}, req).catch(() => null);
    return { user: me };
  });

  route(app, g.register, async ({ body, req, reply }) => {
    await enforce(redis, LIMITS.auth, clientIp(req));
    const { user } = await call(up.identity, identity.register, { body }, req, null, 5000);
    await setSession(reply, user);
    sessionsCreated.inc({ via: 'register' });
    return { user };
  });

  route(app, g.login, async ({ body, req, reply }) => {
    await enforce(redis, LIMITS.auth, clientIp(req));
    const { user } = await call(up.identity, identity.verifyCredentials, { body }, req, null, 5000);
    await setSession(reply, user);
    sessionsCreated.inc({ via: 'login' });
    return { user };
  });

  route(app, g.logout, async ({ req, reply }) => {
    await sessions.destroy(req.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true as const };
  });

  route(app, g.updateMe, async ({ body, req }) => call(up.identity, identity.updateMe, { body }, req));

  // ---------- Pages ----------

  route(app, g.home, async ({ req, user }) => {
    const degraded = new Set<string>();
    const progress = await progressFor(req, degraded);
    const myShows = [...progress.keys()];

    const recent = async () => {
      if (myShows.length) {
        const mine = await call(up.catalog, catalog.recent, { query: { hours: 24 * 7, limit: 12, showIds: myShows.join(',') } }, req);
        if (mine.items.length) return mine;
      }
      return call(up.catalog, catalog.recent, { query: { hours: 72, limit: 12 } }, req);
    };

    const [recentEps, feed, trending, continueWatching] = await Promise.all([
      partial('catalog', degraded, recent, { items: [] }, logger),
      user
        ? partial('journal', degraded, () => call(up.journal, journal.feed, { query: { limit: 12 } }, req), { items: [], nextCursor: null }, logger)
        : { items: [], nextCursor: null },
      partial('discussion', degraded, () => call(up.discussion, discussion.trending, { query: { hours: 48, limit: 8 } }, req), { items: [] }, logger),
      Promise.all(
        [...progress.values()].slice(0, 6).map(async (p) => {
          const show = await partial('catalog', degraded, () => call(up.catalog, catalog.get, { params: { show: p.showId } }, req), null, logger);
          if (!show) return null;
          const season = show.seasons.find((s) => s.number === p.season);
          const nextPos =
            season && p.episode < season.episodeCount
              ? { season: p.season, number: p.episode + 1 }
              : show.seasons.some((s) => s.number === p.season + 1)
                ? { season: p.season + 1, number: 1 }
                : null;
          const next = nextPos
            ? await call(up.catalog, catalog.episode, { params: { show: show.id, ...nextPos } }, req)
                .then((r) => r.episode as EpisodeSummary)
                .catch(() => null)
            : null;
          return { show: show as ShowSummary, progress: p, next };
        }),
      ),
    ]);

    const tonight = await Promise.all(
      recentEps.items.map(async ({ show, episode }) => {
        const thread = await partial(
          'discussion',
          degraded,
          () =>
            call(up.discussion, discussion.episodeThread, { params: { showId: show.id, season: episode.season, episode: episode.number } }, req),
          null,
          logger,
        );
        return {
          show,
          episode,
          postCount: thread?.postCount ?? 0,
          threadId: thread?.id ?? null,
          spoiler: shield(progress.get(show.id), { season: episode.season, episode: episode.number }),
        };
      }),
    );

    const trendShows = await showsFor(trending.items.map((t) => t.thread.showId), req, degraded);
    const trendingView = trending.items.flatMap(({ thread, recentPosts }) => {
      const show = trendShows.get(thread.showId);
      if (!show) return [];
      const p = progress.get(thread.showId);
      const spoiler =
        thread.scope === 'episode'
          ? shield(p, { season: thread.season ?? 0, episode: thread.episode ?? 0 })
          : thread.scope === 'season'
            ? shield(p, { season: thread.season ?? 0, episode: 0 })
            : { locked: false, position: p ? { season: p.season, episode: p.episode } : null };
      return [{ thread, show, recentPosts, spoiler }];
    });

    return {
      tonight,
      continueWatching: continueWatching.filter((x): x is NonNullable<typeof x> => x !== null),
      feed: await activityViews(feed.items, req, degraded),
      trending: trendingView,
      degraded: finish('home', degraded),
    };
  });

  route(app, g.showPage, async ({ params, req, user }) => {
    const degraded = new Set<string>();
    const show = await call(up.catalog, catalog.get, { params: { show: params.show } }, req);
    const [episodes, progress, threads, reviews] = await Promise.all([
      partial('catalog', degraded, () => call(up.catalog, catalog.episodes, { params: { show: show.id } }, req), { items: [] }, logger),
      progressFor(req, degraded, [show.id]),
      partial('discussion', degraded, () => call(up.discussion, discussion.threads, { query: { showId: show.id, limit: 8 } }, req), { items: [] }, logger),
      partial('journal', degraded, () => call(up.journal, journal.reviews, { query: { showId: show.id, limit: 6 } }, req), { items: [], nextCursor: null }, logger),
    ]);
    const mine = progress.get(show.id) ?? null;
    const through = finishedSeason(show, user ? mine : null);
    const overview =
      through === null
        ? null
        : await partial('insight', degraded, () => call(up.insight, insight.show, { params: { showId: show.id }, query: { throughSeason: through } }, req), null, logger);
    if (overview?.overview && shield(mine, overview.overview.through).locked) spoilerReveals.inc({ target: 'show_overview' });
    return {
      show,
      episodes: episodes.items,
      overview,
      overviewThroughSeason: through,
      threads: threads.items,
      reviews: await reviewViews(reviews.items, req),
      progress: mine,
      degraded: finish('show', degraded),
    };
  });

  route(app, g.episodePage, async ({ params, req, user }) => {
    const degraded = new Set<string>();
    const { show, episode } = await call(up.catalog, catalog.episode, { params }, req);
    const at = { season: episode.season, episode: episode.number };
    const [seasonEpisodes, thread, overview, progress, logs] = await Promise.all([
      partial('catalog', degraded, () => call(up.catalog, catalog.episodes, { params: { show: show.id }, query: { season: episode.season } }, req), { items: [] }, logger),
      partial('discussion', degraded, () => call(up.discussion, discussion.episodeThread, { params: { showId: show.id, ...at } }, req), null, logger),
      partial('insight', degraded, () => call(up.insight, insight.episode, { params: { showId: show.id, ...at } }, req), null, logger),
      progressFor(req, degraded, [show.id]),
      user
        ? partial('journal', degraded, () => call(up.journal, journal.myLogs, { query: { episodeId: episode.id } }, req), { items: [] }, logger)
        : { items: [] },
    ]);
    const mine = progress.get(show.id) ?? null;
    const spoiler = shield(mine, at);
    if (spoiler.locked) spoilerReveals.inc({ target: 'episode' });
    return {
      show,
      episode,
      seasonEpisodes: seasonEpisodes.items,
      thread,
      overview,
      me: user ? { logs: logs.items, progress: mine } : null,
      spoiler,
      degraded: finish('episode', degraded),
    };
  });

  route(app, g.userPage, async ({ params, req }) => {
    const degraded = new Set<string>();
    const profile = await call(up.identity, identity.byHandle, { params }, req);
    const [stats, diary] = await Promise.all([
      partial(
        'journal',
        degraded,
        () => call(up.journal, journal.stats, { params: { userId: profile.id } }, req),
        { episodes: 0, shows: 0, minutes: 0, reviews: 0, ratings: Array<number>(10).fill(0), topShows: [] },
        logger,
      ),
      partial('journal', degraded, () => call(up.journal, journal.diary, { params: { userId: profile.id }, query: { limit: 30 } }, req), { items: [], nextCursor: null }, logger),
    ]);
    const [shows, eps] = await Promise.all([
      showsFor(diary.items.map((l) => l.showId), req, degraded),
      diary.items.length
        ? partial('catalog', degraded, () => call(up.catalog, catalog.episodesByIds, { query: { ids: [...new Set(diary.items.map((l) => l.episodeId))].join(',') } }, req), { items: [] as EpisodeSummary[] }, logger)
        : { items: [] as EpisodeSummary[] },
    ]);
    const names = new Map(eps.items.map((e) => [e.id, e.name]));
    return {
      user: profile,
      stats,
      diary: diary.items.map((l) => ({ ...l, show: shows.get(l.showId) ?? null, episodeName: names.get(l.episodeId) ?? null })),
      degraded: finish('user', degraded),
    };
  });

  // ---------- Catalog ----------

  route(app, g.search, async ({ query, req }) => call(up.catalog, catalog.search, { query: { q: query.q, limit: 10, remote: 'auto' } }, req, null, 3500));

  route(app, g.importShow, async ({ body, req, user }) => {
    await enforce(redis, LIMITS.import, user.id);
    return call(up.catalog, catalog.importShow, { body }, req, user, 30_000);
  });

  route(app, g.browse, async ({ query, req }) => call(up.catalog, catalog.list, { query: { sort: query.sort, limit: 36 } }, req));

  // ---------- Discussion ----------

  route(app, g.posts, async ({ params, query, req }) => {
    const page = await call(up.discussion, discussion.posts, { params, query }, req);
    return { items: await withAuthors(page.items, req), nextCursor: page.nextCursor };
  });

  route(app, g.createPost, async ({ params, body, req, user }) => {
    await enforce(redis, LIMITS.post, user.id);
    const post = await call(up.discussion, discussion.createPost, { params, body }, req);
    const authors = await authorsFor([user.id], req);
    return { ...post, author: authors.get(user.id) ?? { id: user.id, handle: user.handle, displayName: user.handle, avatarHue: 0 } };
  });

  route(app, g.createThread, async ({ body, req, user }) => {
    await enforce(redis, LIMITS.thread, user.id);
    const { thread } = await call(up.discussion, discussion.createThread, { body }, req);
    return { thread };
  });

  route(app, g.vote, async ({ params, body, req, user }) => {
    await enforce(redis, LIMITS.vote, user.id);
    return call(up.discussion, discussion.vote, { params, body }, req);
  });

  route(app, g.deletePost, async ({ params, req }) => call(up.discussion, discussion.deletePost, { params }, req));

  route(app, g.report, async ({ params, body, req, user }) => {
    await enforce(redis, LIMITS.report, user.id);
    return call(up.discussion, discussion.report, { params, body }, req);
  });

  route(app, g.citations, async ({ query, req }) => {
    const pairs = query.ids.split(',').map((s) => s.split(':') as [string, string]);
    const ok = /^[0-9a-f-]{36}$/i;
    const postIds = pairs.filter(([k, id]) => k === 'post' && ok.test(id)).map(([, id]) => id).slice(0, 100);
    const reviewIds = pairs.filter(([k, id]) => k === 'review' && ok.test(id)).map(([, id]) => id).slice(0, 100);
    if (!postIds.length && !reviewIds.length) throw badRequest('Pass ids as post:<id> or review:<id>, comma-separated.');
    const [posts, reviews] = await Promise.all([
      postIds.length ? call(up.discussion, discussion.postsByIds, { query: { ids: postIds.join(',') } }, req) : { items: [] },
      reviewIds.length ? call(up.journal, journal.logsByIds, { query: { ids: reviewIds.join(',') } }, req) : { items: [] },
    ]);
    const authors = await authorsFor([...posts.items.map((p) => p.authorId), ...reviews.items.map((r) => r.userId)], req);
    return {
      posts: posts.items.map((p) => ({ ...p, author: authors.get(p.authorId) ?? UNKNOWN_AUTHOR(p.authorId) })),
      // Spoiler-flagged reviews keep their flag; the web app shields them.
      reviews: reviews.items.filter((r) => r.review).map((r) => ({ ...r, author: authors.get(r.userId) ?? UNKNOWN_AUTHOR(r.userId) })),
    };
  });

  // ---------- Journal ----------

  route(app, g.log, async ({ body, req, user }) => {
    await enforce(redis, LIMITS.log, user.id);
    const { items } = await call(up.catalog, catalog.episodesByIds, { query: { ids: body.episodeId } }, req);
    const ep = items[0];
    if (!ep || ep.showId !== body.showId || ep.season !== body.season || ep.number !== body.episode) {
      throw badRequest('That episode doesn’t match the show, season and number given.');
    }
    if (!ep.aired) throw badRequest('That episode hasn’t aired yet.');
    return call(up.journal, journal.log, { body: { ...body, runtime: ep.runtime } }, req);
  });

  route(app, g.deleteLog, async ({ params, req }) => call(up.journal, journal.deleteLog, { params }, req));

  route(app, g.setProgress, async ({ params, body, req }) => call(up.journal, journal.setProgress, { params, body }, req));

  route(app, g.reviews, async ({ query, req }) => {
    const page = await call(up.journal, journal.reviews, { query: { ...query, limit: 20 } }, req);
    return { items: await reviewViews(page.items, req), nextCursor: page.nextCursor };
  });

  route(app, g.feed, async ({ query, req }) => {
    const degraded = new Set<string>();
    const page = await call(up.journal, journal.feed, { query }, req);
    return { items: await activityViews(page.items, req, degraded), nextCursor: page.nextCursor };
  });

  route(app, g.follow, async ({ params, req }) => call(up.identity, identity.follow, { params }, req));
  route(app, g.unfollow, async ({ params, req }) => call(up.identity, identity.unfollow, { params }, req));

  // ---------- Live and telemetry ----------

  registerLiveRoute(app, deps.hub);

  route(app, g.rum, async ({ body, req }) => {
    await enforce(redis, LIMITS.rum, clientIp(req));
    for (const m of body.metrics) {
      const routeLabel = RUM_ROUTES.has(m.route) ? m.route : 'other';
      if (m.name === 'CLS') layoutShift.observe({ route: routeLabel }, m.value);
      else webVitals.observe({ metric: m.name, route: routeLabel }, m.value / 1000);
    }
    return { ok: true as const };
  });

  return app;
}
