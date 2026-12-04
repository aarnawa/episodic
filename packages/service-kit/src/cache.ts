import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import { cacheRequests } from './metrics.ts';

export interface CacheOptions {
  name: string;
  ttlSeconds: number;
  /** Turned off by `CACHE_ENABLED=false`, so its effect can be benchmarked honestly. */
  enabled: boolean;
}

/** How long a load may take and still be saved. */
const CLAIM_SECONDS = 60;

/** Saves the value only if this reader still holds the claim it made before loading. */
const STORE_IF_CLAIMED = `
if redis.call('GET', KEYS[2]) ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
redis.call('DEL', KEYS[2])
return 1`;

/**
 * Read-through Redis cache with single-flight (one loader per key per process) and
 * jittered TTLs (±10%) so hot keys don't all expire in the same second.
 *
 * A reader claims the key before it loads, and `invalidate` removes the claim. So a slow reader
 * that loaded the old value can't save it over a newer write, even from another process.
 */
export class ReadThroughCache {
  readonly #redis: Redis;
  readonly #opts: CacheOptions;
  readonly #inflight = new Map<string, Promise<unknown>>();

  constructor(redis: Redis, opts: CacheOptions) {
    this.#redis = redis;
    this.#opts = opts;
  }

  #key(key: string): string {
    return `cache:${this.#opts.name}:${key}`;
  }
  #claim(key: string): string {
    return `cache-claim:${this.#opts.name}:${key}`;
  }

  async get<T>(key: string, load: () => Promise<T>): Promise<T> {
    if (!this.#opts.enabled) {
      cacheRequests.inc({ cache: this.#opts.name, result: 'bypass' });
      return load();
    }
    const pending = this.#inflight.get(key);
    if (pending) {
      cacheRequests.inc({ cache: this.#opts.name, result: 'hit' });
      return pending as Promise<T>;
    }
    const promise = this.#readOrLoad(key, load);
    this.#inflight.set(key, promise);
    try {
      return await promise;
    } finally {
      // An invalidation may have let a newer load take this place.
      if (this.#inflight.get(key) === promise) this.#inflight.delete(key);
    }
  }

  async #readOrLoad<T>(key: string, load: () => Promise<T>): Promise<T> {
    const raw = await this.#redis.get(this.#key(key)).catch(() => null);
    if (raw !== null) {
      cacheRequests.inc({ cache: this.#opts.name, result: 'hit' });
      return JSON.parse(raw) as T;
    }
    cacheRequests.inc({ cache: this.#opts.name, result: 'miss' });
    const token = randomUUID();
    await this.#redis.set(this.#claim(key), token, 'EX', CLAIM_SECONDS).catch(() => undefined);
    const value = await load();
    const ttl = Math.max(1, Math.round(this.#opts.ttlSeconds * (0.9 + Math.random() * 0.2)));
    await this.#redis
      .eval(STORE_IF_CLAIMED, 2, this.#key(key), this.#claim(key), token, JSON.stringify(value), ttl)
      .catch(() => undefined);
    return value;
  }

  async invalidate(...keys: string[]): Promise<void> {
    if (!keys.length) return;
    for (const key of keys) this.#inflight.delete(key);
    await this.#redis
      .del(...keys.flatMap((k) => [this.#key(k), this.#claim(k)]))
      .catch(() => undefined);
  }
}
