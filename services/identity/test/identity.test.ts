import { EventPublisher } from '@episodic/events';
import { createDatabase, initMetrics, type App } from '@episodic/service-kit';
import { bearer, metricValue, testAuth } from '@episodic/service-kit/testing';
import { flushRedis, migratedDatabase, testLogger, testRedis, truncateSchema } from '@episodic/testkit';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import * as schema from '../src/db/schema.ts';

let app: App;
let url: string;
const redis = testRedis(1);
let close: () => Promise<void>;

beforeAll(async () => {
  initMetrics('identity');
  url = await migratedDatabase({ schema: 'identity', folder: fileURLToPath(new URL('../drizzle', import.meta.url)) });
  const database = createDatabase({ url, schema, applicationName: 'identity-test' });
  close = database.close;
  app = await buildApp({
    db: database.db,
    events: new EventPublisher({ redis, producer: 'identity' }),
    auth: testAuth('identity'),
    logger: testLogger(),
    adminHandles: ['boss'],
  });
});

afterAll(async () => {
  await app.close();
  await close();
  redis.disconnect();
});

beforeEach(async () => {
  await truncateSchema(url, 'identity');
  await flushRedis(redis);
});

const register = async (handle: string, email = `${handle}@example.com`) => {
  const res = await app.inject({
    method: 'POST',
    url: '/users',
    headers: await bearer(null),
    payload: { email, handle, displayName: handle.toUpperCase(), password: 'correct horse battery' },
  });
  return res;
};

describe('identity', () => {
  it('rejects calls without an internal token', async () => {
    const res = await app.inject({ method: 'GET', url: '/users/me' });
    expect(res.statusCode).toBe(401);
    expect(res.headers['content-type']).toContain('application/problem+json');
  });

  it('registers a user, hashes the password and publishes user.registered', async () => {
    const res = await register('ana', 'Ana@Example.com');
    expect(res.statusCode).toBe(201);
    const { user } = res.json();
    expect(user).toMatchObject({ handle: 'ana', email: 'ana@example.com', role: 'member', followers: 0 });
    expect(user).not.toHaveProperty('passwordHash');

    const events = await redis.xrange('ev:identity', '-', '+');
    expect(events).toHaveLength(1);
    expect(JSON.parse(events[0]![1][1]!)).toMatchObject({ type: 'user.registered', payload: { handle: 'ana' } });
  });

  it('gives admin role to configured handles', async () => {
    const res = await register('boss');
    expect(res.json().user.role).toBe('admin');
  });

  it('refuses duplicate emails and handles with a clear message', async () => {
    await register('ana');
    const dupEmail = await register('ana2', 'ANA@example.com');
    expect(dupEmail.statusCode).toBe(409);
    expect(dupEmail.json().detail).toMatch(/email/);
    const dupHandle = await register('ana', 'other@example.com');
    expect(dupHandle.statusCode).toBe(409);
    expect(dupHandle.json().detail).toMatch(/handle/);
  });

  it('returns field errors for invalid input', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/users',
      headers: await bearer(null),
      payload: { email: 'nope', handle: 'A!', displayName: '', password: 'short' },
    });
    expect(res.statusCode).toBe(400);
    const paths = res.json().errors.map((e: { path: string }) => e.path);
    expect(paths).toEqual(expect.arrayContaining(['email', 'handle', 'password']));
  });

  it('verifies credentials and counts outcomes', async () => {
    await register('ana');
    const before = await metricValue('identity_credential_checks_total', { outcome: 'wrong_password' });
    const ok = await app.inject({
      method: 'POST',
      url: '/credentials/verify',
      headers: await bearer(null),
      payload: { email: 'ANA@example.com', password: 'correct horse battery' },
    });
    expect(ok.statusCode).toBe(200);
    const bad = await app.inject({
      method: 'POST',
      url: '/credentials/verify',
      headers: await bearer(null),
      payload: { email: 'ana@example.com', password: 'wrong password here' },
    });
    expect(bad.statusCode).toBe(401);
    expect(await metricValue('identity_credential_checks_total', { outcome: 'wrong_password' })).toBe(before + 1);
  });

  it('follows and unfollows idempotently, keeping counts right', async () => {
    const ana = (await register('ana')).json().user;
    const ben = (await register('ben')).json().user;
    const asAna = await bearer({ id: ana.id, handle: 'ana', role: 'member' });
    for (let i = 0; i < 2; i++) {
      const res = await app.inject({ method: 'PUT', url: `/users/${ben.id}/follow`, headers: asAna });
      expect(res.statusCode).toBe(200);
    }
    const profile = await app.inject({ method: 'GET', url: '/users/by-handle/ben', headers: asAna });
    expect(profile.json()).toMatchObject({ followers: 1, isFollowing: true });

    const ids = await app.inject({ method: 'GET', url: `/internal/users/${ana.id}/following-ids`, headers: asAna });
    expect(ids.json().ids).toEqual([ben.id]);

    await app.inject({ method: 'DELETE', url: `/users/${ben.id}/follow`, headers: asAna });
    await app.inject({ method: 'DELETE', url: `/users/${ben.id}/follow`, headers: asAna });
    const after = await app.inject({ method: 'GET', url: '/users/by-handle/ben', headers: asAna });
    expect(after.json()).toMatchObject({ followers: 0, isFollowing: false });

    const types = (await redis.xrange('ev:identity', '-', '+')).map((e) => JSON.parse(e[1][1]!).type);
    expect(types.filter((t) => t === 'user.followed')).toHaveLength(1);
    expect(types.filter((t) => t === 'user.unfollowed')).toHaveLength(1);
  });

  it('records request metrics by route template, not raw URL', async () => {
    const ana = (await register('ana')).json().user;
    const headers = await bearer({ id: ana.id, handle: 'ana', role: 'member' });
    await app.inject({ method: 'GET', url: '/users/by-handle/ana', headers });
    expect(
      await metricValue('http_server_requests_total', { route: '/users/by-handle/:handle', method: 'GET', status_class: '2xx' }),
    ).toBeGreaterThanOrEqual(1);
    const scrape = await app.inject({ method: 'GET', url: '/metrics' });
    expect(scrape.body).not.toContain('/users/by-handle/ana"');
  });
});
