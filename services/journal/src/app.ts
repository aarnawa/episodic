import { journalRoutes as r, type Activity, type LogEntry, type Progress } from '@episodic/contracts';
import type { EventPublisher } from '@episodic/events';
import {
  counter,
  createServer,
  decodeCursor,
  encodeCursor,
  notFound,
  route,
  uuidv7,
  type App,
  type InternalAuth,
  type Logger,
  type ReadinessCheck,
} from '@episodic/service-kit';
import { and, desc, eq, inArray, isNotNull, lte, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from './db/schema.ts';
import { activities, follows, logs, progress, type ActivityRow, type LogRow, type ProgressRow } from './db/schema.ts';

export type Db = NodePgDatabase<typeof schema>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface Deps {
  db: Db;
  events: EventPublisher;
  auth: InternalAuth;
  logger: Logger;
  readiness?: ReadinessCheck[];
}

const logsWritten = counter({
  name: 'journal_logs_total',
  help: 'Episodes logged, by kind (watch, rewatch)',
  labelNames: ['kind'] as const,
});
const reviewsWritten = counter({ name: 'journal_reviews_total', help: 'Logs that include a written review' });

export const toLog = (l: LogRow): LogEntry => ({
  id: l.id,
  userId: l.userId,
  showId: l.showId,
  episodeId: l.episodeId,
  season: l.season,
  episode: l.episode,
  watchedOn: l.watchedOn,
  rating: l.rating,
  liked: l.liked,
  rewatch: l.rewatch,
  review: l.review,
  reviewHasSpoilers: l.reviewHasSpoilers,
  createdAt: l.createdAt.toISOString(),
});

const toActivity = (a: ActivityRow): Activity => ({
  id: a.id,
  actorId: a.actorId,
  verb: a.verb,
  showId: a.showId,
  episodeId: a.episodeId,
  season: a.season,
  episode: a.episode,
  rating: a.rating,
  excerpt: a.excerpt,
  targetId: a.targetId,
  createdAt: a.createdAt.toISOString(),
});

const toProgress = (p: ProgressRow): Progress => ({
  showId: p.showId,
  season: p.season,
  episode: p.episode,
  updatedAt: p.updatedAt.toISOString(),
});

/** Review excerpts shown in feeds and events. Spoiler-flagged reviews never get one. */
export const excerptOf = (review: string | null, spoilers: boolean): string | null => {
  if (!review || spoilers) return null;
  const flat = review.replace(/\|\|[\s\S]*?\|\|/g, '▒▒▒').replace(/\s+/g, ' ').trim();
  return flat.length > 280 ? `${flat.slice(0, 279).trimEnd()}…` : flat;
};

/** The user's current rating for an episode: the most recent log that has one. */
async function effectiveRating(tx: Db | Tx, userId: string, episodeId: string): Promise<number | null> {
  const [row] = await tx
    .select({ rating: logs.rating })
    .from(logs)
    .where(and(eq(logs.userId, userId), eq(logs.episodeId, episodeId), isNotNull(logs.rating)))
    .orderBy(desc(logs.createdAt))
    .limit(1);
  return row?.rating ?? null;
}

/** Reviews ranked by substance and freshness: longer reviews score higher, decaying over ~a month. */
const reviewScore = sql`ln(2 + length(${logs.review})) * exp(-extract(epoch from (now() - ${logs.createdAt})) / 2592000.0)`;

const reviewScope = (q: { showId: string; season?: number; episode?: number; throughSeason?: number }): SQL | undefined =>
  and(
    eq(logs.showId, q.showId),
    isNotNull(logs.review),
    q.season !== undefined ? eq(logs.season, q.season) : undefined,
    q.episode !== undefined ? eq(logs.episode, q.episode) : undefined,
    q.throughSeason !== undefined ? lte(logs.season, q.throughSeason) : undefined,
  );

const today = () => new Date().toISOString().slice(0, 10);

export async function buildApp(deps: Deps): Promise<App> {
  const { db, events } = deps;
  const app = await createServer({ name: 'journal', logger: deps.logger, auth: deps.auth, readiness: deps.readiness });

  route(app, r.log, async ({ body, user }) => {
    const { log, previous, current, advanced } = await db.transaction(async (tx) => {
      const previous = await effectiveRating(tx, user.id, body.episodeId);
      const [log] = await tx
        .insert(logs)
        .values({
          id: uuidv7(),
          userId: user.id,
          showId: body.showId,
          episodeId: body.episodeId,
          season: body.season,
          episode: body.episode,
          watchedOn: body.watchedOn ?? today(),
          rating: body.rating,
          liked: body.liked,
          rewatch: body.rewatch,
          review: body.review || null,
          reviewHasSpoilers: body.reviewHasSpoilers,
          runtime: body.runtime,
        })
        .returning();
      // Logging an episode moves progress forward, never back.
      const [moved] = await tx
        .insert(progress)
        .values({ userId: user.id, showId: body.showId, season: body.season, episode: body.episode })
        .onConflictDoUpdate({
          target: [progress.userId, progress.showId],
          set: { season: body.season, episode: body.episode, updatedAt: new Date() },
          setWhere: sql`(${progress.season}, ${progress.episode}) < (${body.season}, ${body.episode})`,
        })
        .returning();
      await tx.insert(activities).values({
        id: uuidv7(),
        actorId: user.id,
        verb: log!.review ? 'reviewed' : 'logged',
        showId: body.showId,
        episodeId: body.episodeId,
        season: body.season,
        episode: body.episode,
        rating: body.rating,
        excerpt: excerptOf(log!.review, log!.reviewHasSpoilers),
        targetId: log!.id,
      });
      return { log: log!, previous, current: body.rating ?? previous, advanced: Boolean(moved) };
    });

    logsWritten.inc({ kind: log.rewatch ? 'rewatch' : 'watch' });
    if (log.review) reviewsWritten.inc();
    await events.publish('episode.logged', {
      logId: log.id,
      userId: user.id,
      episodeId: log.episodeId,
      showId: log.showId,
      season: log.season,
      episode: log.episode,
      rating: current,
      previousRating: previous,
      liked: log.liked,
      hasReview: Boolean(log.review),
      reviewExcerpt: excerptOf(log.review, log.reviewHasSpoilers),
    });
    const [pos] = await db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, user.id), eq(progress.showId, log.showId)));
    if (advanced) {
      await events.publish('progress.updated', { userId: user.id, showId: log.showId, season: pos!.season, episode: pos!.episode });
    }
    return { log: toLog(log), progress: toProgress(pos!) };
  });

  route(app, r.deleteLog, async ({ params, user }) => {
    const result = await db.transaction(async (tx) => {
      const [log] = await tx
        .select()
        .from(logs)
        .where(and(eq(logs.id, params.id), eq(logs.userId, user.id)))
        .for('update');
      if (!log) return null;
      const before = await effectiveRating(tx, user.id, log.episodeId);
      await tx.delete(logs).where(eq(logs.id, log.id));
      await tx.delete(activities).where(eq(activities.targetId, log.id));
      const after = await effectiveRating(tx, user.id, log.episodeId);
      return { log, before, after };
    });
    if (!result) throw notFound('That log');
    const { log, before, after } = result;
    await events.publish('episode.unlogged', {
      logId: log.id,
      userId: user.id,
      episodeId: log.episodeId,
      showId: log.showId,
      season: log.season,
      episode: log.episode,
      rating: before,
      newRating: after,
    });
    return { ok: true as const };
  });

  route(app, r.myLogs, async ({ query, user }) => {
    const rows = await db
      .select()
      .from(logs)
      .where(and(eq(logs.userId, user.id), eq(logs.episodeId, query.episodeId)))
      .orderBy(desc(logs.createdAt));
    return { items: rows.map(toLog) };
  });

  route(app, r.diary, async ({ params, query }) => {
    const cursor = decodeCursor<{ w: string; c: string; i: string }>(query.cursor);
    let month: SQL | undefined;
    if (query.month) {
      const [y, m] = query.month.split('-').map(Number) as [number, number];
      const start = `${query.month}-01`;
      const end = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
      month = sql`${logs.watchedOn} >= ${start} and ${logs.watchedOn} < ${end}`;
    }
    const rows = await db
      .select()
      .from(logs)
      .where(
        and(
          eq(logs.userId, params.userId),
          month,
          cursor ? sql`(${logs.watchedOn}, ${logs.createdAt}, ${logs.id}) < (${cursor.w}, ${cursor.c}, ${cursor.i})` : undefined,
        ),
      )
      .orderBy(desc(logs.watchedOn), desc(logs.createdAt), desc(logs.id))
      .limit(query.limit + 1);
    const items = rows.slice(0, query.limit);
    const last = items.at(-1);
    return {
      items: items.map(toLog),
      nextCursor:
        rows.length > query.limit && last
          ? encodeCursor({ w: last.watchedOn, c: last.createdAt.toISOString(), i: last.id })
          : null,
    };
  });

  route(app, r.stats, async ({ params }) => {
    const uid = params.userId;
    const [totals, ratingRows, top] = await Promise.all([
      db
        .select({
          episodes: sql<number>`count(distinct ${logs.episodeId})`.mapWith(Number),
          shows: sql<number>`count(distinct ${logs.showId})`.mapWith(Number),
          minutes: sql<number>`coalesce(sum(${logs.runtime}), 0)`.mapWith(Number),
          reviews: sql<number>`count(${logs.review})`.mapWith(Number),
        })
        .from(logs)
        .where(eq(logs.userId, uid)),
      db.execute<{ rating: number; n: number }>(sql`
        select rating, count(*)::int as n from (
          select distinct on (episode_id) rating from ${logs}
          where user_id = ${uid} and rating is not null
          order by episode_id, created_at desc
        ) latest group by rating`),
      db
        .select({ showId: logs.showId, episodes: sql<number>`count(distinct ${logs.episodeId})`.mapWith(Number) })
        .from(logs)
        .where(eq(logs.userId, uid))
        .groupBy(logs.showId)
        .orderBy(desc(sql`count(distinct ${logs.episodeId})`))
        .limit(5),
    ]);
    const ratings = Array<number>(10).fill(0);
    for (const row of ratingRows.rows) ratings[Number(row.rating) - 1] = Number(row.n);
    return { ...totals[0]!, ratings, topShows: top };
  });

  route(app, r.reviews, async ({ query }) => {
    const offset = decodeCursor<{ o: number }>(query.cursor)?.o ?? 0;
    const rows = await db
      .select()
      .from(logs)
      .where(reviewScope(query))
      .orderBy(desc(reviewScore), desc(logs.createdAt))
      .limit(query.limit + 1)
      .offset(offset);
    return {
      items: rows.slice(0, query.limit).map(toLog),
      nextCursor: rows.length > query.limit ? encodeCursor({ o: offset + query.limit }) : null,
    };
  });

  route(app, r.logsByIds, async ({ query }) => {
    if (!query.ids.length) return { items: [] };
    const rows = await db.select().from(logs).where(inArray(logs.id, [...new Set(query.ids)]));
    return { items: rows.map(toLog) };
  });

  route(app, r.internalReviews, async ({ query }) => {
    const [rows, [total]] = await Promise.all([
      db.select().from(logs).where(reviewScope(query)).orderBy(desc(reviewScore)).limit(query.limit),
      db.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(logs).where(reviewScope(query)),
    ]);
    return { items: rows.map(toLog), total: total?.n ?? 0 };
  });

  route(app, r.progress, async ({ query, user }) => {
    const rows = await db
      .select()
      .from(progress)
      .where(
        and(
          eq(progress.userId, user.id),
          query.showIds ? (query.showIds.length ? inArray(progress.showId, query.showIds) : sql`false`) : undefined,
        ),
      )
      .orderBy(desc(progress.updatedAt));
    return { items: rows.map(toProgress) };
  });

  route(app, r.setProgress, async ({ params, body, user }) => {
    const [row] = await db
      .insert(progress)
      .values({ userId: user.id, showId: params.showId, season: body.season, episode: body.episode })
      .onConflictDoUpdate({
        target: [progress.userId, progress.showId],
        set: { season: body.season, episode: body.episode, updatedAt: new Date() },
      })
      .returning();
    await events.publish('progress.updated', { userId: user.id, showId: params.showId, ...body });
    return toProgress(row!);
  });

  const activityPage = async (where: SQL, q: { cursor?: string; limit: number }) => {
    const cursor = decodeCursor<{ c: string; i: string }>(q.cursor);
    const rows = await db
      .select()
      .from(activities)
      .where(and(where, cursor ? sql`(${activities.createdAt}, ${activities.id}) < (${cursor.c}, ${cursor.i})` : undefined))
      .orderBy(desc(activities.createdAt), desc(activities.id))
      .limit(q.limit + 1);
    const items = rows.slice(0, q.limit);
    const last = items.at(-1);
    return {
      items: items.map(toActivity),
      nextCursor: rows.length > q.limit && last ? encodeCursor({ c: last.createdAt.toISOString(), i: last.id }) : null,
    };
  };

  route(app, r.feed, async ({ query, user }) =>
    activityPage(sql`${activities.actorId} in (select ${follows.followeeId} from ${follows} where ${follows.followerId} = ${user.id})`, query),
  );

  route(app, r.userActivity, async ({ params, query }) => activityPage(eq(activities.actorId, params.userId), query));

  return app;
}
