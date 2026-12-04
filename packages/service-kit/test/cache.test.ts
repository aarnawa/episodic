import type { Redis } from 'ioredis';
import { describe, expect, it } from 'vitest';
import { ReadThroughCache } from '../src/cache.ts';
import { metricValue } from '../src/testing.ts';

/** Just enough of Redis for the cache: get, set with EX, del, and the script that stores a claimed value. */
class MemoryRedis {
  store = new Map<string, { value: string; ttl: number }>();
  down = false;
  async get(key: string) {
    if (this.down) throw new Error('redis down');
    return this.store.get(key)?.value ?? null;
  }
  async set(key: string, value: string, _ex: 'EX', ttl: number) {
    if (this.down) throw new Error('redis down');
    this.store.set(key, { value, ttl });
    return 'OK';
  }
  async eval(_script: string, _keys: number, key: string, claim: string, token: string, value: string, ttl: number) {
    if (this.down) throw new Error('redis down');
    if (this.store.get(claim)?.value !== token) return 0;
    this.store.set(key, { value, ttl });
    this.store.delete(claim);
    return 1;
  }
  async del(...keys: string[]) {
    keys.forEach((k) => this.store.delete(k));
    return keys.length;
  }
}

const make = (name: string, enabled = true, ttlSeconds = 100) => {
  const redis = new MemoryRedis();
  return { redis, cache: new ReadThroughCache(redis as unknown as Redis, { name, ttlSeconds, enabled }) };
};
const count = (cache: string, result: string) => metricValue('cache_requests_total', { cache, result });

describe('ReadThroughCache', () => {
  it('loads once for a burst of concurrent readers (single-flight)', async () => {
    const { cache } = make('burst');
    let loads = 0;
    const load = async () => {
      loads++;
      await new Promise((r) => setTimeout(r, 20));
      return { n: 1 };
    };
    const results = await Promise.all(Array.from({ length: 25 }, () => cache.get('k', load)));
    expect(loads).toBe(1);
    expect(results.every((r) => r.n === 1)).toBe(true);
    expect(await count('burst', 'miss')).toBe(1);
    expect(await count('burst', 'hit')).toBe(24);
  });

  it('serves from Redis afterwards, caches "not found", and invalidates', async () => {
    const { cache, redis } = make('slugs');
    let loads = 0;
    const lookup = async () => (loads++, null);
    expect(await cache.get('missing', lookup)).toBeNull();
    expect(await cache.get('missing', lookup)).toBeNull();
    expect(loads).toBe(1);
    await cache.invalidate('missing');
    expect(redis.store.size).toBe(0);
    await cache.get('missing', lookup);
    expect(loads).toBe(2);
  });

  it("never saves a value that was invalidated while it was loading", async () => {
    const { cache, redis } = make('race');
    let rating = 6;
    let finish = () => {};
    const slow = cache.get('k', async () => {
      const read = rating; // the old value...
      await new Promise<void>((r) => (finish = r));
      return read;
    });
    await new Promise((r) => setTimeout(r, 5));
    rating = 7.5; // ...then a write lands and clears the cache...
    await cache.invalidate('k');
    // ...and a reader who arrives afterwards must not join the old load.
    const after = cache.get('k', async () => rating);
    finish();
    expect(await slow).toBe(6);
    expect(await after).toBe(7.5);
    expect(await cache.get('k', async () => 'reloaded')).toBe(7.5);
    expect(redis.store.size).toBe(1);
  });

  it('holds when the write happens in another process', async () => {
    const { cache, redis } = make('two');
    const other = new ReadThroughCache(redis as unknown as Redis, { name: 'two', ttlSeconds: 100, enabled: true });
    let finish = () => {};
    const slow = cache.get('k', async () => {
      await new Promise<void>((r) => (finish = r));
      return 'old';
    });
    await new Promise((r) => setTimeout(r, 5));
    await other.invalidate('k');
    finish();
    await slow;
    expect(await other.get('k', async () => 'new')).toBe('new');
    expect(await cache.get('k', async () => 'unused')).toBe('new');
  });

  it('jitters TTLs by ±10% so hot keys expire at different times', async () => {
    const { cache, redis } = make('ttl', true, 1000);
    for (let i = 0; i < 40; i++) await cache.get(`k${i}`, async () => i);
    const ttls = [...redis.store.values()].map((e) => e.ttl);
    expect(Math.min(...ttls)).toBeGreaterThanOrEqual(900);
    expect(Math.max(...ttls)).toBeLessThanOrEqual(1100);
    expect(new Set(ttls).size).toBeGreaterThan(5);
  });

  it('falls back to the loader when Redis is down', async () => {
    const { cache, redis } = make('down');
    redis.down = true;
    expect(await cache.get('k', async () => 'fresh')).toBe('fresh');
  });

  it('can be switched off for benchmarks, and says so in its metrics', async () => {
    const { cache, redis } = make('off', false);
    let loads = 0;
    await cache.get('k', async () => ++loads);
    await cache.get('k', async () => ++loads);
    expect(loads).toBe(2);
    expect(redis.store.size).toBe(0);
    expect(await count('off', 'bypass')).toBe(2);
  });
});
