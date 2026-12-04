import { catalogRoutes as r, type RemoteShow, type Show, type ShowSummary } from '@episodic/contracts';
import type { EventPublisher } from '@episodic/events';
import {
  createServer,
  notFound,
  route,
  toIso,
  type App,
  type InternalAuth,
  type Logger,
  type ReadinessCheck,
} from '@episodic/service-kit';
import { and, asc, count, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { cacheKey, type Caches } from './caches.ts';
import type * as schema from './db/schema.ts';
import { episodes, shows, type EpisodeRow } from './db/schema.ts';
import { toEpisode, toEpisodeSummary, toShowSummary, UUID_RE } from './domain.ts';
import { importShow } from './importer.ts';
import type { CatalogProvider } from './provider.ts';

export interface Deps {
  db: NodePgDatabase<typeof schema>;
  events: EventPublisher;
  auth: InternalAuth;
  logger: Logger;
  caches: Caches;
  provider: CatalogProvider;
  readiness?: ReadinessCheck[];
}

/** How long a search waits for TVmaze before it answers with stored shows alone. */
const REMOTE_SEARCH_MS = 1500;

async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

export async function buildApp(deps: Deps): Promise<App> {
  const { db, caches, provider, logger } = deps;
  const app = await createServer({ name: 'catalog', logger, auth: deps.auth, readiness: deps.readiness });

  /** A show key is a slug or an id. Returns the id, or throws 404. */
  const resolveShowId = async (key: string): Promise<string> => {
    const id = UUID_RE.test(key)
      ? key
      : await caches.slug.get(key, async () => {
          const [row] = await db.select({ id: shows.id }).from(shows).where(eq(shows.slug, key)).limit(1);
          return row?.id ?? null;
        });
    if (!id) throw notFound('That show');
    return id;
  };

  const loadShow = (id: string) =>
    caches.show.get<Show | null>(id, async () => {
      const [s] = await db.select().from(shows).where(eq(shows.id, id)).limit(1);
      if (!s) return null;
      const now = new Date();
      const [seasons, [latest], [next]] = await Promise.all([
        db
          .select({
            number: episodes.season,
            episodeCount: count(),
            airedCount: sql<number>`count(*) filter (where ${episodes.airstamp} <= now())`.mapWith(Number),
            premiered: sql<string | null>`to_char(min(${episodes.airdate}), 'YYYY-MM-DD')`,
          })
          .from(episodes)
          .where(eq(episodes.showId, id))
          .groupBy(episodes.season)
          .orderBy(episodes.season),
        db
          .select()
          .from(episodes)
          .where(and(eq(episodes.showId, id), lte(episodes.airstamp, now)))
          .orderBy(desc(episodes.airstamp))
          .limit(1),
        db
          .select()
          .from(episodes)
          .where(and(eq(episodes.showId, id), sql`${episodes.airstamp} > ${now}`))
          .orderBy(asc(episodes.airstamp))
          .limit(1),
      ]);
      const ref = (e: EpisodeRow | undefined) =>
        e ? { id: e.id, season: e.season, number: e.number, name: e.name, airstamp: toIso(e.airstamp) } : null;
      return {
        ...toShowSummary(s),
        tvmazeId: s.tvmazeId,
        summary: s.summary,
        backdropUrl: s.backdropUrl,
        runtime: s.runtime,
        officialSite: s.officialSite,
        seasons,
        latestEpisode: ref(latest),
        nextEpisode: ref(next),
        sourceUrl: `https://www.tvmaze.com/shows/${s.tvmazeId}`,
      };
    });

  const showOr404 = async (key: string): Promise<Show> => {
    const show = await loadShow(await resolveShowId(key));
    if (!show) throw notFound('That show');
    return show;
  };

  const summaryOf = (show: Show): ShowSummary => ({
    id: show.id,
    slug: show.slug,
    name: show.name,
    network: show.network,
    premiered: show.premiered,
    status: show.status,
    genres: show.genres,
    posterUrl: show.posterUrl,
    rating: show.rating,
  });

  route(app, r.search, async ({ query }) => {
    const q = query.q.toLowerCase();
    const contains = `%${escapeLike(q)}%`;
    const prefix = `${escapeLike(q)}%`;
    const name = sql`lower(${shows.name})`;
    const rows = await db
      .select()
      .from(shows)
      .where(sql`${name} % ${q} or ${name} like ${contains}`)
      .orderBy(
        desc(
          sql`similarity(${name}, ${q}) + case when ${name} like ${prefix} then 0.6 when ${name} like ${contains} then 0.3 else 0 end`,
        ),
        desc(shows.weight),
      )
      .limit(query.limit);
    const items = rows.map(toShowSummary);

    let remote: RemoteShow[] = [];
    if (query.remote === 'auto' && items.length < query.limit) {
      try {
        // Well inside the gateway's deadline, so a slow TVmaze costs the suggestions and not the
        // whole search. A late answer is still cached for the next person.
        const found = await within(REMOTE_SEARCH_MS, caches.remoteSearch.get(q, () => provider.search(q)));
        const known = new Set(
          found.length
            ? (
                await db
                  .select({ tvmazeId: shows.tvmazeId })
                  .from(shows)
                  .where(inArray(shows.tvmazeId, found.map((f) => f.tvmazeId)))
              ).map((x) => x.tvmazeId)
            : [],
        );
        remote = found.filter((f) => !known.has(f.tvmazeId)).slice(0, 6);
      } catch (err) {
        logger.warn({ err: String(err) }, 'remote search unavailable; returning local results only');
      }
    }
    return { items, remote };
  });

  route(app, r.importShow, async ({ body }) => {
    const result = await importShow(deps, body.tvmazeId, 'user');
    if (!result) throw notFound('That show on TVmaze');
    return { show: toShowSummary(result.show), created: result.created };
  });

  route(app, r.list, async ({ query }) =>
    caches.list.get(`${query.sort}:${query.limit}`, async () => {
      const latestAired = sql`(select max(e.airstamp) from ${episodes} e where e.show_id = ${shows.id} and e.airstamp <= now())`;
      const order =
        query.sort === 'rating'
          ? [desc(sql`${shows.ratingSum}::float / nullif(${shows.ratingCount}, 0)`), desc(shows.ratingCount)]
          : query.sort === 'recent'
            ? [sql`${latestAired} desc nulls last`, desc(shows.weight)]
            : [desc(sql`${shows.ratingCount} * 4 + ${shows.weight}`), asc(shows.name)];
      const rows = await db
        .select()
        .from(shows)
        .where(query.sort === 'rating' ? gte(shows.ratingCount, 3) : undefined)
        .orderBy(...order)
        .limit(query.limit);
      return { items: rows.map(toShowSummary) };
    }),
  );

  route(app, r.get, async ({ params }) => showOr404(params.show));

  route(app, r.episodes, async ({ params, query }) => {
    const showId = await resolveShowId(params.show);
    return caches.episodes.get(cacheKey.episodes(showId, query.season), async () => {
      const rows = await db
        .select()
        .from(episodes)
        .where(and(eq(episodes.showId, showId), query.season !== undefined ? eq(episodes.season, query.season) : undefined))
        .orderBy(episodes.season, episodes.number);
      return { items: rows.map(toEpisodeSummary) };
    });
  });

  route(app, r.episode, async ({ params }) => {
    const show = await showOr404(params.show);
    const found = await caches.episode.get(cacheKey.episode(show.id, params.season, params.number), async () => {
      const [e] = await db
        .select()
        .from(episodes)
        .where(and(eq(episodes.showId, show.id), eq(episodes.season, params.season), eq(episodes.number, params.number)))
        .limit(1);
      return e ? toEpisode(e) : null;
    });
    if (!found) throw notFound('That episode');
    return { show: summaryOf(show), episode: found };
  });

  route(app, r.recent, async ({ query }) => {
    const load = async () => {
      const now = new Date();
      const since = new Date(now.getTime() - query.hours * 3600_000);
      const rows = await db
        .select({ e: episodes, s: shows })
        .from(episodes)
        .innerJoin(shows, eq(shows.id, episodes.showId))
        .where(
          and(
            gte(episodes.airstamp, since),
            lte(episodes.airstamp, now),
            query.showIds ? inArray(episodes.showId, query.showIds.length ? query.showIds : [UUID_ZERO]) : undefined,
          ),
        )
        .orderBy(desc(episodes.airstamp))
        .limit(query.limit);
      return { items: rows.map(({ e, s }) => ({ episode: toEpisodeSummary(e), show: toShowSummary(s) })) };
    };
    // Personalised lists (filtered by the viewer's shows) are not shared, so not cached.
    return query.showIds ? load() : caches.recent.get(`${query.hours}:${query.limit}`, load);
  });

  route(app, r.showsByIds, async ({ query }) => {
    if (!query.ids.length) return { items: [] };
    const rows = await db.select().from(shows).where(inArray(shows.id, [...new Set(query.ids)]));
    return { items: rows.map(toShowSummary) };
  });

  route(app, r.episodesByIds, async ({ query }) => {
    if (!query.ids.length) return { items: [] };
    const rows = await db.select().from(episodes).where(inArray(episodes.id, [...new Set(query.ids)]));
    return { items: rows.map(toEpisodeSummary) };
  });

  return app;
}

const UUID_ZERO = '00000000-0000-0000-0000-000000000000';
