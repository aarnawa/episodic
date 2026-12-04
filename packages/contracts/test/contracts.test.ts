import { describe, expect, it } from 'vitest';
import {
  catalogRoutes,
  comparePosition,
  discussionRoutes,
  episodeCode,
  EventEnvelope,
  eventSchemas,
  fillPath,
  gatewayRoutes,
  identityRoutes,
  insightRoutes,
  journalRoutes,
  LiveMessage,
  streamOf,
  type EventType,
  type RouteSpec,
} from '../src/index.ts';

const services: Record<string, Record<string, RouteSpec>> = {
  identity: identityRoutes,
  catalog: catalogRoutes,
  journal: journalRoutes,
  discussion: discussionRoutes,
  insight: insightRoutes,
  gateway: gatewayRoutes,
};
const all = Object.entries(services).flatMap(([service, routes]) =>
  Object.entries(routes).map(([name, spec]) => ({ service, name, spec })),
);

describe('route contracts', () => {
  it.each(all.map((r) => [`${r.service}.${r.name}`, r] as const))('%s: path params match the params schema', (_, { spec }) => {
    const inPath = [...spec.path.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => m[1]).sort();
    const inSchema = Object.keys(spec.params?.shape ?? {}).sort();
    expect(inSchema).toEqual(inPath);
  });

  it('never has two routes on the same method and path within a service', () => {
    for (const [service, routes] of Object.entries(services)) {
      const keys = Object.values(routes).map((r) => `${r.method} ${r.path.replace(/:[A-Za-z0-9_]+/g, ':')}`);
      expect(keys.filter((k, i) => keys.indexOf(k) !== i), service).toEqual([]);
    }
  });

  it('keeps the public API under /v1 and service APIs off it', () => {
    for (const { service, spec } of all) {
      expect(spec.path.startsWith('/v1/'), `${service} ${spec.path}`).toBe(service === 'gateway');
    }
  });

  it('only lets reads go without a body, and never puts a body on a GET', () => {
    for (const { service, name, spec } of all) {
      if (spec.method === 'GET' || spec.method === 'DELETE') expect(spec.body, `${service}.${name}`).toBeUndefined();
    }
  });

  it('fills paths safely', () => {
    expect(fillPath('/shows/:show/episodes/:season/:number', { show: 'the bear', season: 2, number: 7 })).toBe('/shows/the%20bear/episodes/2/7');
    expect(fillPath('/users/:id', { id: '../admin' })).toBe('/users/..%2Fadmin');
    expect(() => fillPath('/users/:id', {})).toThrow(/missing path param id/);
  });
});

describe('events', () => {
  it('routes every event type to its producer’s stream', () => {
    const producers: Record<string, string> = {
      user: 'ev:identity',
      show: 'ev:catalog',
      episode: 'ev:journal',
      progress: 'ev:journal',
      thread: 'ev:discussion',
      post: 'ev:discussion',
      overview: 'ev:insight',
    };
    for (const type of Object.keys(eventSchemas) as EventType[]) {
      expect(streamOf(type), type).toBe(producers[type.split('.')[0]!]);
    }
  });

  it('validates the envelope', () => {
    const envelope = {
      id: '01a2e000-0000-7000-8000-000000000001',
      type: 'user.followed',
      version: 1,
      occurredAt: '2026-12-01T20:00:00.000Z',
      producer: 'identity',
      payload: { followerId: '01a2e000-0000-7000-8000-000000000002', followeeId: '01a2e000-0000-7000-8000-000000000003' },
    };
    expect(EventEnvelope.safeParse(envelope).success).toBe(true);
    expect(EventEnvelope.safeParse({ ...envelope, version: 2 }).success).toBe(false);
    expect(eventSchemas['user.followed'].safeParse(envelope.payload).success).toBe(true);
    expect(eventSchemas['user.followed'].safeParse({ followerId: 'nope' }).success).toBe(false);
  });

  it('accepts only known live messages', () => {
    const base = { threadId: '01a2e000-0000-7000-8000-000000000001', postId: '01a2e000-0000-7000-8000-000000000002', occurredAt: '2026-12-01T20:00:00.000Z' };
    expect(LiveMessage.safeParse({ kind: 'post.voted', ...base, score: 3 }).success).toBe(true);
    expect(LiveMessage.safeParse({ kind: 'post.deleted', ...base }).success).toBe(false);
    expect(LiveMessage.safeParse({ kind: 'post.voted', ...base, score: 1.5 }).success).toBe(false);
  });
});

describe('positions', () => {
  it('orders by season, then episode', () => {
    const sorted = [
      { season: 2, episode: 1 },
      { season: 1, episode: 10 },
      { season: 1, episode: 2 },
    ].sort(comparePosition);
    expect(sorted).toEqual([
      { season: 1, episode: 2 },
      { season: 1, episode: 10 },
      { season: 2, episode: 1 },
    ]);
    expect(episodeCode(1, 9)).toBe('S01E09');
    expect(episodeCode(12, 104)).toBe('S12E104');
  });
});
