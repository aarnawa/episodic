import { EventConsumer } from '@episodic/events';
import type { Logger, Redis } from '@episodic/service-kit';
import { instrumentedWorker, watchQueue } from '@episodic/service-kit/jobs';
import { Queue } from 'bullmq';
import { invalidateEpisode } from './caches.ts';
import { shows } from './db/schema.ts';
import { importShow, type ImportDeps } from './importer.ts';
import { applyRatingChange } from './ratings.ts';

export const SYNC_QUEUE = 'catalog-sync';

type SyncJob = { name: 'sync-updates'; data: Record<string, never> } | { name: 'refresh-show'; data: { tvmazeId: number } };

export interface BackgroundDeps extends ImportDeps {
  logger: Logger;
  /** A plain connection; the consumer and BullMQ open their own blocking connections from it. */
  redis: Redis;
  syncIntervalMinutes: number;
}

/**
 * The catalog worker:
 * - applies `episode.logged` / `episode.unlogged` events to rating aggregates (exactly once),
 * - pulls TVmaze's update feed on a schedule and refreshes stored shows that changed.
 */
export async function startBackground(deps: BackgroundDeps): Promise<() => Promise<void>> {
  const { db, caches, logger, redis } = deps;

  const consumer = new EventConsumer({
    redis,
    group: 'catalog',
    streams: ['ev:journal'],
    logger,
    handlers: {
      'episode.logged': async (p, env) => {
        if (p.rating === p.previousRating) return;
        const applied = await applyRatingChange(db, {
          eventId: env.id,
          showId: p.showId,
          episodeId: p.episodeId,
          add: p.rating,
          remove: p.previousRating,
        });
        if (applied) await invalidateEpisode(caches, p.showId, p.season, p.episode);
      },
      'episode.unlogged': async (p, env) => {
        if (p.rating === p.newRating) return;
        const applied = await applyRatingChange(db, {
          eventId: env.id,
          showId: p.showId,
          episodeId: p.episodeId,
          add: p.newRating,
          remove: p.rating,
        });
        if (applied) await invalidateEpisode(caches, p.showId, p.season, p.episode);
      },
    },
  });
  await consumer.start();

  const connection = redis.duplicate({ maxRetriesPerRequest: null, connectionName: 'catalog-bullmq' });
  const queue = new Queue<SyncJob['data'], void, SyncJob['name']>(SYNC_QUEUE, {
    connection,
    defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 30_000 }, removeOnComplete: 500, removeOnFail: 1000 },
  });
  await queue.upsertJobScheduler(
    'sync-updates',
    { every: deps.syncIntervalMinutes * 60_000 },
    { name: 'sync-updates', data: {} },
  );
  const stopWatching = watchQueue(queue);

  const worker = instrumentedWorker<SyncJob['data'], void, SyncJob['name']>(
    SYNC_QUEUE,
    async (job) => {
      if (job.name === 'sync-updates') {
        const updates = await deps.provider.updatedSince('day');
        const stored = await db.select({ tvmazeId: shows.tvmazeId, syncedAt: shows.syncedAt }).from(shows);
        const stale = stored.filter((s) => {
          const changed = updates.get(s.tvmazeId);
          return changed !== undefined && changed * 1000 > s.syncedAt.getTime();
        });
        await queue.addBulk(
          stale.map((s) => ({
            name: 'refresh-show' as const,
            data: { tvmazeId: s.tvmazeId },
            opts: { jobId: `refresh-${s.tvmazeId}-${updates.get(s.tvmazeId)}` },
          })),
        );
        logger.info({ changed: updates.size, refreshing: stale.length }, 'TVmaze update feed checked');
        return;
      }
      const { tvmazeId } = job.data as { tvmazeId: number };
      await importShow(deps, tvmazeId, 'sync');
    },
    // TVmaze allows ~20 calls per 10 s; each refresh makes 2.
    { connection, concurrency: 1, limiter: { max: 4, duration: 1000 }, logger },
  );

  return async () => {
    stopWatching();
    await Promise.allSettled([worker.close(), consumer.stop()]);
    await queue.close();
    connection.disconnect();
  };
}
