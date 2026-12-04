import type { Queue } from 'bullmq';
import { and, eq, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from './db/schema.ts';
import { scopes, type ScopeRow } from './db/schema.ts';

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export const OVERVIEW_QUEUE = 'insight-overviews';
export type OverviewJob = { key: string; force?: boolean };

export const scopeKey = {
  episode: (showId: string, season: number, episode: number) => `e:${showId}:${season}:${episode}`,
  season: (showId: string, season: number) => `s:${showId}:${season}`,
  show: (showId: string, throughSeason: number) => `sh:${showId}:${throughSeason}`,
};

export interface Thresholds {
  /** Inputs needed before a first overview is written. */
  minInputs: number;
  /** Rewrite when new inputs reach this share of the last input (and at least minInputs). */
  growthShare: number;
  /** Rewrite anything older than this that has had at least one new input. */
  staleAfterMs: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = { minInputs: 10, growthShare: 0.2, staleAfterMs: 12 * 3600_000 };

/** Whether this scope should be (re)written now. */
export function isDue(row: ScopeRow, t: Thresholds, now = Date.now()): boolean {
  if (!row.lastGeneratedAt) return row.totalInputs >= t.minInputs;
  if (row.newInputs >= Math.max(t.minInputs, Math.ceil(t.growthShare * row.lastInputCount))) return true;
  return row.newInputs > 0 && now - row.lastGeneratedAt.getTime() >= t.staleAfterMs;
}

/** Stale = an update is due but has not landed within `graceMs`. */
export function isStale(row: ScopeRow, t: Thresholds, now = Date.now(), graceMs = 15 * 60_000): boolean {
  if (row.queuedAt) return now - row.queuedAt.getTime() > graceMs;
  return isDue(row, t, now);
}

const jobId = (key: string) => `ov-${key.replaceAll(':', '_')}`;

/** Queue a write for each due scope that isn't already queued. */
export async function enqueueDue(db: Db, queue: Queue<OverviewJob>, rows: ScopeRow[], t: Thresholds): Promise<string[]> {
  const due = rows.filter((r) => !r.queuedAt && isDue(r, t));
  for (const row of due) {
    await db.update(scopes).set({ queuedAt: new Date() }).where(eq(scopes.key, row.key));
    await queue.add('overview', { key: row.key }, { jobId: jobId(row.key) });
  }
  return due.map((r) => r.key);
}

export async function enqueueForced(db: Db, queue: Queue<OverviewJob>, key: string): Promise<void> {
  await db.update(scopes).set({ queuedAt: new Date() }).where(eq(scopes.key, key));
  await queue.add('overview', { key, force: true }, { jobId: `${jobId(key)}-forced-${Date.now()}` });
}

/**
 * Count one new post or review against every overview it feeds: its episode, its season,
 * and each show overview "through season N" with N at or after its season.
 */
export async function countInput(
  tx: Db | Tx,
  input: { showId: string; season: number; episode: number | null },
): Promise<ScopeRow[]> {
  const { showId, season, episode } = input;
  const bump = { totalInputs: sql`${scopes.totalInputs} + 1`, newInputs: sql`${scopes.newInputs} + 1` };
  const keys: (typeof scopes.$inferInsert)[] = [
    { key: scopeKey.season(showId, season), showId, scope: 'season', season },
    { key: scopeKey.show(showId, season), showId, scope: 'show', throughSeason: season },
  ];
  if (episode !== null) keys.unshift({ key: scopeKey.episode(showId, season, episode), showId, scope: 'episode', season, episode });

  // Make sure the direct scopes exist (starting at zero), then bump every affected scope once.
  await tx.insert(scopes).values(keys).onConflictDoNothing();
  const direct = keys.filter((k) => k.scope !== 'show').map((k) => k.key);
  return tx
    .update(scopes)
    .set(bump)
    .where(
      or(
        inArray(scopes.key, direct),
        and(eq(scopes.showId, showId), eq(scopes.scope, 'show'), gte(scopes.throughSeason, season)),
      ),
    )
    .returning();
}

/** Scopes that went stale (12h with new input) or whose job seems lost (queued 30+ min ago). */
export async function sweepCandidates(db: Db, t: Thresholds): Promise<ScopeRow[]> {
  const staleBefore = new Date(Date.now() - t.staleAfterMs);
  const lostBefore = new Date(Date.now() - 30 * 60_000);
  const rows = await db
    .select()
    .from(scopes)
    .where(
      or(
        and(isNull(scopes.queuedAt), sql`${scopes.newInputs} > 0`, lt(scopes.lastGeneratedAt, staleBefore)),
        lt(scopes.queuedAt, lostBefore),
      ),
    )
    .limit(200);
  // A lost job is re-queued from scratch.
  return rows.map((r) => (r.queuedAt && r.queuedAt < lostBefore ? { ...r, queuedAt: null } : r));
}
