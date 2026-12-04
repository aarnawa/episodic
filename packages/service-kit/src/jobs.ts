import { Worker, type Job, type Processor, type Queue, type WorkerOptions } from 'bullmq';
import type { Logger } from './logger.ts';
import { gauge, histogram } from './metrics.ts';

export const jobDuration = histogram({
  name: 'job_duration_seconds',
  help: 'Background job run time, by queue, job name and outcome (ok, error)',
  labelNames: ['queue', 'name', 'outcome'] as const,
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120],
});

export const queueJobs = gauge({
  name: 'queue_jobs',
  help: 'Jobs in a BullMQ queue, by state (waiting, active, delayed, failed)',
  labelNames: ['queue', 'state'] as const,
});

const STATES = ['waiting', 'active', 'delayed', 'failed'] as const;

/** A BullMQ worker whose jobs are timed into `job_duration_seconds` and logged on failure. */
export function instrumentedWorker<D, R, N extends string>(
  queue: string,
  processor: (job: Job<D, R, N>) => Promise<R>,
  opts: WorkerOptions & { logger: Logger },
): Worker<D, R, N> {
  const { logger, ...rest } = opts;
  const run: Processor<D, R, N> = async (job) => {
    const end = jobDuration.startTimer({ queue, name: job.name });
    try {
      const result = await processor(job);
      end({ outcome: 'ok' });
      return result;
    } catch (err) {
      end({ outcome: 'error' });
      logger.warn({ queue, job: job.name, id: job.id, attempt: job.attemptsMade + 1, err: String(err) }, 'job failed');
      throw err;
    }
  };
  const worker = new Worker<D, R, N>(queue, run, rest);
  worker.on('error', (err) => logger.error({ queue, err: String(err) }, 'worker error'));
  return worker;
}

/** Refresh `queue_jobs` for a queue every `intervalMs`. Returns a stop function. */
export function watchQueue(queue: Queue, intervalMs = 15_000): () => void {
  const tick = async () => {
    const counts = await queue.getJobCounts(...STATES).catch(() => null);
    if (!counts) return;
    for (const state of STATES) queueJobs.set({ queue: queue.name, state }, counts[state] ?? 0);
  };
  void tick();
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
