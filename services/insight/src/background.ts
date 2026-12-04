import { EventConsumer } from '@episodic/events';
import type { Redis } from '@episodic/service-kit';
import { instrumentedWorker, watchQueue } from '@episodic/service-kit/jobs';
import { Queue } from 'bullmq';
import { processedEvents } from './db/schema.ts';
import { generateOverview, type GeneratorDeps } from './generator.ts';
import { countInput, enqueueDue, OVERVIEW_QUEUE, sweepCandidates, type OverviewJob } from './scopes.ts';

export interface BackgroundDeps extends GeneratorDeps {
  redis: Redis;
  queue: Queue<OverviewJob>;
  concurrency?: number;
  sweepEveryMs?: number;
}

export function createQueue(redis: Redis): { queue: Queue<OverviewJob>; close: () => Promise<void> } {
  const connection = redis.duplicate({ maxRetriesPerRequest: null, connectionName: 'insight-queue' });
  const queue = new Queue<OverviewJob>(OVERVIEW_QUEUE, {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 60_000 },
      removeOnComplete: true,
      removeOnFail: true,
    },
  });
  return {
    queue,
    close: async () => {
      await queue.close();
      connection.disconnect();
    },
  };
}

/**
 * The insight worker:
 * - counts new posts and reviews per scope, queueing a rewrite when a threshold is crossed,
 * - writes overviews from the queue (rate-limited, with the daily budget),
 * - sweeps for overviews gone stale and jobs that went missing.
 */
export async function startBackground(deps: BackgroundDeps): Promise<() => Promise<void>> {
  const { db, logger, queue, thresholds } = deps;

  const consumer = new EventConsumer({
    redis: deps.redis,
    logger,
    group: 'insight',
    streams: ['ev:discussion', 'ev:journal'],
    handlers: {
      'post.created': async (p, env) => {
        if (p.season === null) return; // show-wide threads never feed spoiler-scoped overviews
        const rows = await db.transaction(async (tx) => {
          const fresh = await tx.insert(processedEvents).values({ eventId: env.id }).onConflictDoNothing().returning();
          return fresh.length ? countInput(tx, { showId: p.showId, season: p.season!, episode: p.episode }) : [];
        });
        await enqueueDue(db, queue, rows, thresholds);
      },
      'episode.logged': async (p, env) => {
        if (!p.hasReview) return;
        const rows = await db.transaction(async (tx) => {
          const fresh = await tx.insert(processedEvents).values({ eventId: env.id }).onConflictDoNothing().returning();
          return fresh.length ? countInput(tx, { showId: p.showId, season: p.season, episode: p.episode }) : [];
        });
        await enqueueDue(db, queue, rows, thresholds);
      },
    },
  });
  await consumer.start();

  const connection = deps.redis.duplicate({ maxRetriesPerRequest: null, connectionName: 'insight-worker' });
  const worker = instrumentedWorker<OverviewJob, string, string>(
    OVERVIEW_QUEUE,
    async (job) => generateOverview(deps, job.data.key, job.data.force ?? false),
    // A few calls at a time keeps spend smooth and stays well inside API rate limits.
    { connection, concurrency: deps.concurrency ?? 2, limiter: { max: 20, duration: 60_000 }, logger },
  );
  const stopWatching = watchQueue(queue);

  const sweep = setInterval(() => {
    void sweepCandidates(db, thresholds)
      .then((rows) => enqueueDue(db, queue, rows, thresholds))
      .then((keys) => keys.length && logger.info({ keys: keys.length }, 'stale overviews queued'))
      .catch((err) => logger.warn({ err: String(err) }, 'overview sweep failed'));
  }, deps.sweepEveryMs ?? 15 * 60_000);
  sweep.unref();

  return async () => {
    clearInterval(sweep);
    stopWatching();
    await Promise.allSettled([worker.close(), consumer.stop()]);
    connection.disconnect();
  };
}
