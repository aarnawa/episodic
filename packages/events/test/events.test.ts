import { initMetrics } from '@episodic/service-kit';
import { metricValue } from '@episodic/service-kit/testing';
import { flushRedis, testLogger, testRedis } from '@episodic/testkit';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EventConsumer, EventPublisher, type Handlers } from '../src/index.ts';

const DB = 2;
const admin = testRedis(DB);
const publisher = new EventPublisher({ redis: admin, producer: 'test' });
const consumers: EventConsumer[] = [];

const waitFor = async (check: () => Promise<boolean> | boolean, ms = 5000) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(25);
  }
  throw new Error('condition not met in time');
};

const consume = async (handlers: Handlers, extra: Partial<ConstructorParameters<typeof EventConsumer>[0]> = {}) => {
  const c = new EventConsumer({
    redis: testRedis(DB),
    group: 'testers',
    streams: ['ev:identity'],
    handlers,
    logger: testLogger(),
    blockMs: 100,
    ...extra,
  });
  consumers.push(c);
  await c.start();
  return c;
};

const followed = () => ({ followerId: randomUUID(), followeeId: randomUUID() });

beforeAll(() => {
  initMetrics('events-test');
});

beforeEach(async () => {
  await flushRedis(admin);
});

afterEach(async () => {
  await Promise.all(consumers.splice(0).map((c) => c.stop()));
});

describe('EventPublisher', () => {
  it('rejects payloads that break the event contract', async () => {
    await expect(publisher.publish('user.followed', { followerId: 'nope' } as never)).rejects.toThrow();
    expect(await admin.xlen('ev:identity')).toBe(0);
  });

  it('writes a versioned envelope to the producer stream', async () => {
    const env = await publisher.publish('user.followed', followed());
    const [entry] = (await admin.xrange('ev:identity', '-', '+')) as [string, string[]][];
    expect(JSON.parse(entry![1][1]!)).toMatchObject({ id: env.id, type: 'user.followed', version: 1, producer: 'test' });
  });
});

describe('EventConsumer', () => {
  it('delivers events published before it started, then acknowledges them', async () => {
    const seen: string[] = [];
    const before = await publisher.publish('user.followed', followed());
    await consume({ 'user.followed': async (_p, e) => void seen.push(e.id) });
    const after = await publisher.publish('user.followed', followed());
    await waitFor(() => seen.length === 2);
    expect(seen).toEqual([before.id, after.id]);
    await waitFor(async () => ((await admin.xpending('ev:identity', 'testers')) as [number])[0] === 0);
    expect(await metricValue('events_consumed_total', { type: 'user.followed', consumer: 'testers', outcome: 'ok' })).toBeGreaterThanOrEqual(2);
  });

  it('handles a redelivered event only once', async () => {
    let calls = 0;
    const env = await publisher.publish('user.followed', followed());
    // Simulate an at-least-once redelivery: the same envelope lands on the stream twice.
    await admin.xadd('ev:identity', '*', 'event', JSON.stringify(env));
    await consume({ 'user.followed': async () => void calls++ });
    await waitFor(async () => (await metricValue('events_consumed_total', { type: 'user.followed', consumer: 'testers', outcome: 'duplicate' })) >= 1);
    expect(calls).toBe(1);
  });

  it('retries a failing handler and dead-letters it after the delivery limit', async () => {
    let attempts = 0;
    await consume(
      {
        'user.followed': async () => {
          attempts++;
          throw new Error('boom');
        },
      },
      { retryIdleMs: 40, maxDeliveries: 3 },
    );
    await publisher.publish('user.followed', followed());
    await waitFor(async () => (await admin.xlen('dlq:ev:identity')) === 1);
    expect(attempts).toBeGreaterThanOrEqual(2);
    const [dead] = (await admin.xrange('dlq:ev:identity', '-', '+')) as [string, string[]][];
    expect(dead![1]).toEqual(expect.arrayContaining(['group', 'testers']));
    await waitFor(async () => ((await admin.xpending('ev:identity', 'testers')) as [number])[0] === 0);
  });

  it('acknowledges malformed entries without calling handlers', async () => {
    let calls = 0;
    await admin.xadd('ev:identity', '*', 'event', JSON.stringify({ hello: 'world' }));
    await consume({ 'user.followed': async () => void calls++ });
    await waitFor(async () => ((await admin.xinfo('GROUPS', 'ev:identity')) as unknown[][]).length > 0);
    await waitFor(async () => (await metricValue('events_consumed_total', { type: 'unknown', consumer: 'testers', outcome: 'invalid' })) >= 1);
    expect(calls).toBe(0);
  });
});
