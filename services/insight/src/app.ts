import { insightRoutes as r, type Overview, type OverviewStatus } from '@episodic/contracts';
import { createServer, notFound, route, type App, type InternalAuth, type Logger, type ReadinessCheck } from '@episodic/service-kit';
import type { Queue } from 'bullmq';
import { and, desc, eq, lte, max } from 'drizzle-orm';
import { overviews, scopes, type OverviewRow } from './db/schema.ts';
import { overviewAge, overviewsServed } from './metrics.ts';
import { enqueueForced, isDue, isStale, scopeKey, type Db, type OverviewJob, type Thresholds } from './scopes.ts';

export interface Deps {
  db: Db;
  queue: Queue<OverviewJob>;
  auth: InternalAuth;
  logger: Logger;
  thresholds: Thresholds;
  readiness?: ReadinessCheck[];
}

export const toOverview = (o: OverviewRow): Overview => ({
  id: o.id,
  scope: o.scope,
  showId: o.showId,
  season: o.season,
  episode: o.episode,
  through: { season: o.throughSeason, episode: o.throughEpisode },
  version: o.version,
  content: o.content,
  provider: o.provider,
  model: o.model,
  inputPosts: o.inputPosts,
  totalPosts: o.totalPosts,
  inputReviews: o.inputReviews,
  citationValidity: o.citationValidity,
  generatedAt: o.generatedAt.toISOString(),
});

export async function buildApp(deps: Deps): Promise<App> {
  const { db, thresholds } = deps;
  const app = await createServer({ name: 'insight', logger: deps.logger, auth: deps.auth, readiness: deps.readiness });

  const status = async (key: string): Promise<OverviewStatus> => {
    const [[row], [latest]] = await Promise.all([
      db.select().from(scopes).where(eq(scopes.key, key)),
      db.select().from(overviews).where(eq(overviews.key, key)).orderBy(desc(overviews.version)).limit(1),
    ]);
    const total = row?.totalInputs ?? 0;
    if (latest && row) {
      const now = Date.now();
      overviewsServed.inc({ scope: latest.scope, freshness: isStale(row, thresholds, now) ? 'stale' : 'fresh' });
      overviewAge.observe({ scope: latest.scope }, (now - latest.generatedAt.getTime()) / 1000);
    }
    const queued = Boolean(row?.queuedAt);
    return {
      state: latest ? 'ready' : queued || (row && isDue(row, thresholds)) ? 'pending' : 'insufficient',
      postsNeeded: latest ? 0 : Math.max(0, thresholds.minInputs - total),
      regenerating: Boolean(latest) && queued,
      overview: latest ? toOverview(latest) : null,
    };
  };

  route(app, r.episode, async ({ params }) => status(scopeKey.episode(params.showId, params.season, params.episode)));
  route(app, r.season, async ({ params }) => status(scopeKey.season(params.showId, params.season)));
  // A reader who has finished season 3 of a show discussed only in season 1 still gets the season 1
  // overview: the newest one that stays within what they've seen.
  route(app, r.show, async ({ params, query }) => {
    const limit = query.throughSeason;
    const newest = async (table: typeof overviews | typeof scopes) => {
      const [row] = await db
        .select({ n: max(table.throughSeason) })
        .from(table)
        .where(
          and(eq(table.showId, params.showId), eq(table.scope, 'show'), limit === undefined ? undefined : lte(table.throughSeason, limit)),
        );
      return row?.n ?? null;
    };
    const through = (await newest(overviews)) ?? (await newest(scopes)) ?? limit ?? 1;
    return status(scopeKey.show(params.showId, through));
  });

  route(app, r.refresh, async ({ params }) => {
    const [o] = await db.select({ key: overviews.key }).from(overviews).where(eq(overviews.id, params.id));
    if (!o) throw notFound('That overview');
    await enqueueForced(db, deps.queue, o.key);
    return { ok: true as const };
  });

  return app;
}
