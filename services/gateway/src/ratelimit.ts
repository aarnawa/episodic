import { tooManyRequests, type Redis } from '@episodic/service-kit';
import { rateLimited } from './metrics.ts';

export interface Limit {
  bucket: string;
  max: number;
  windowSeconds: number;
}

export const LIMITS = {
  auth: { bucket: 'auth', max: 10, windowSeconds: 60 },
  post: { bucket: 'post', max: 8, windowSeconds: 60 },
  thread: { bucket: 'thread', max: 3, windowSeconds: 300 },
  vote: { bucket: 'vote', max: 120, windowSeconds: 60 },
  log: { bucket: 'log', max: 30, windowSeconds: 60 },
  import: { bucket: 'import', max: 10, windowSeconds: 300 },
  report: { bucket: 'report', max: 20, windowSeconds: 600 },
  rum: { bucket: 'rum', max: 60, windowSeconds: 60 },
} as const satisfies Record<string, Limit>;

const messages: Record<string, string> = {
  auth: 'Too many sign-in attempts. Wait a minute and try again.',
  post: 'You’re posting very fast. Take a breath and try again in a minute.',
  thread: 'You’ve started a few threads already. Try again in a few minutes.',
};

/** Fixed-window counter per bucket and subject (user id or IP). Fails open if Redis is down. */
export async function enforce(redis: Redis, limit: Limit, subject: string): Promise<void> {
  const now = Date.now() / 1000;
  const window = Math.floor(now / limit.windowSeconds);
  const key = `rl:${limit.bucket}:${subject}:${window}`;
  const result = await redis
    .multi()
    .incr(key)
    .expire(key, limit.windowSeconds + 1)
    .exec()
    .catch(() => null);
  const count = Number(result?.[0]?.[1] ?? 0);
  if (count > limit.max) {
    rateLimited.inc({ bucket: limit.bucket });
    throw tooManyRequests(
      messages[limit.bucket] ?? 'Slow down a little and try again shortly.',
      (window + 1) * limit.windowSeconds - now,
    );
  }
}
