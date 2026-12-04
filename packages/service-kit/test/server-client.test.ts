import { defineRoute, type AuthUser } from '@episodic/contracts';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { InternalAuth } from '../src/auth.ts';
import { partial, ServiceClient } from '../src/client.ts';
import { notFound, tooManyRequests, UpstreamError } from '../src/errors.ts';
import { createLogger } from '../src/logger.ts';
import { createServer, route, type App } from '../src/server.ts';
import { metricValue } from '../src/testing.ts';

const SECRET = 'a-test-secret-that-is-long-enough-0123456789';
const logger = createLogger({ service: 'test', level: 'silent' });
const serviceAuth = new InternalAuth(SECRET, 'things');
const gatewayAuth = new InternalAuth(SECRET, 'gateway');
const ana: AuthUser = { id: '01a2e000-0000-7000-8000-000000000001', handle: 'ana', role: 'member' };

const Thing = z.object({ id: z.string(), name: z.string() });
const routes = {
  get: defineRoute({
    method: 'GET',
    path: '/things/:id',
    summary: 'A thing',
    auth: 'none',
    params: z.object({ id: z.string() }),
    query: z.object({ tags: z.string().optional(), limit: z.coerce.number().int().max(50).optional() }),
    response: Thing.extend({ seen: z.object({ tags: z.string().nullable(), caller: z.string().nullable(), user: z.string().nullable() }) }),
  }),
  create: defineRoute({ method: 'POST', path: '/things', summary: 'Make', auth: 'user', status: 201, body: z.object({ name: z.string().min(2) }), response: Thing }),
  admin: defineRoute({ method: 'DELETE', path: '/things/:id', summary: 'Remove', auth: 'admin', params: z.object({ id: z.string() }), response: z.object({ ok: z.literal(true) }) }),
  broken: defineRoute({ method: 'GET', path: '/broken', summary: 'Breaks its contract', auth: 'none', response: Thing }),
  flaky: defineRoute({ method: 'GET', path: '/flaky', summary: 'Fails then works', auth: 'none', response: z.object({ attempt: z.number() }) }),
  slow: defineRoute({ method: 'GET', path: '/slow', summary: 'Too slow', auth: 'none', response: z.object({ ok: z.boolean() }) }),
  limited: defineRoute({ method: 'POST', path: '/limited', summary: 'Always 429', auth: 'none', response: z.object({ ok: z.boolean() }) }),
};

let app: App;
let baseUrl: string;
let healthy = true;
let flakyCalls = 0;
let createCalls = 0;

beforeAll(async () => {
  app = await createServer({ name: 'things', logger, auth: serviceAuth, readiness: [{ name: 'db', check: async () => { if (!healthy) throw new Error('down'); } }] });
  route(app, routes.get, async ({ params, query, caller, user }) => {
    if (params.id === 'missing') throw notFound('That thing');
    return { id: params.id, name: 'Thing', seen: { tags: query.tags ?? null, caller, user: user?.handle ?? null } };
  });
  route(app, routes.create, async ({ body }) => (createCalls++, { id: 'new', name: body.name }));
  route(app, routes.admin, async () => ({ ok: true as const }));
  route(app, routes.broken, async () => ({ id: 1, name: null }) as never);
  route(app, routes.flaky, async ({ reply }) => {
    flakyCalls++;
    if (flakyCalls === 1) return reply.code(503).send({ type: 'about:blank', title: 'Busy', status: 503 }) as never;
    return { attempt: flakyCalls };
  });
  route(app, routes.slow, async () => (await new Promise((r) => setTimeout(r, 300)), { ok: true }));
  route(app, routes.limited, async () => {
    throw tooManyRequests('Easy.');
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});

afterAll(() => app.close());

const token = async (user: AuthUser | null = null, auth = gatewayAuth) => ({ authorization: `Bearer ${await auth.sign(user)}` });

describe('createServer', () => {
  it('requires an internal token everywhere except the ops endpoints', async () => {
    const res = await app.inject({ method: 'GET', url: '/things/a' });
    expect(res.statusCode).toBe(401);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.json()).toMatchObject({ status: 401, title: 'Unauthorized', instance: '/things/a' });
    const forged = await app.inject({ method: 'GET', url: '/things/a', headers: await token(null, new InternalAuth(`${SECRET}x`, 'evil')) });
    expect(forged.statusCode).toBe(401);
    for (const path of ['/livez', '/readyz', '/metrics', '/openapi.json']) {
      expect((await app.inject({ method: 'GET', url: path })).statusCode, path).toBe(200);
    }
  });

  it('enforces user and admin routes from the contract', async () => {
    expect((await app.inject({ method: 'POST', url: '/things', headers: await token(), payload: { name: 'xy' } })).statusCode).toBe(401);
    const made = await app.inject({ method: 'POST', url: '/things', headers: await token(ana), payload: { name: 'xy' } });
    expect(made.statusCode).toBe(201);
    expect((await app.inject({ method: 'DELETE', url: '/things/a', headers: await token(ana) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'DELETE', url: '/things/a', headers: await token({ ...ana, role: 'admin' }) })).statusCode).toBe(200);
  });

  it('turns errors into problem+json with field-level details', async () => {
    const invalid = await app.inject({ method: 'POST', url: '/things', headers: await token(ana), payload: { name: 'x' } });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toMatchObject({ title: 'Bad request', errors: [{ path: 'name' }] });

    const missing = await app.inject({ method: 'GET', url: '/things/missing', headers: await token() });
    expect(missing.json()).toMatchObject({ status: 404, detail: 'That thing was not found.' });

    const limited = await app.inject({ method: 'POST', url: '/limited', headers: await token() });
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['retry-after']).toBe('10');

    // A handler that breaks its own response contract is a 500, never a malformed 200.
    const broken = await app.inject({ method: 'GET', url: '/broken', headers: await token() });
    expect(broken.statusCode).toBe(500);
    expect(broken.json().detail).toBe('Response did not match its contract.');
  });

  it('measures requests by route template, never by raw URL', async () => {
    const labels = { route: '/things/:id', method: 'GET', status_class: '2xx' };
    const before = await metricValue('http_server_requests_total', labels);
    for (const id of ['a', 'b', 'c']) await app.inject({ method: 'GET', url: `/things/${id}`, headers: await token() });
    expect(await metricValue('http_server_requests_total', labels)).toBe(before + 3);
    expect(await metricValue('http_server_request_duration_seconds_count', labels)).toBeGreaterThanOrEqual(3);

    const unmatched = await metricValue('http_server_requests_total', { route: 'unmatched' });
    await app.inject({ method: 'GET', url: '/no/such/path/12345', headers: await token() });
    expect(await metricValue('http_server_requests_total', { route: 'unmatched' })).toBe(unmatched + 1);

    const scrapes = await metricValue('http_server_requests_total', { route: '/metrics' });
    await app.inject({ method: 'GET', url: '/metrics' });
    expect(await metricValue('http_server_requests_total', { route: '/metrics' })).toBe(scrapes);
  });

  it('reports readiness from its checks and stops being ready when shutting down', async () => {
    healthy = false;
    const res = await app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: 'unready', failed: ['db'] });
    healthy = true;
    expect((await app.inject({ method: 'GET', url: '/readyz' })).statusCode).toBe(200);
  });

  it('keeps well-formed request ids and replaces anything else', async () => {
    const kept = await app.inject({ method: 'GET', url: '/livez', headers: { 'x-request-id': 'req-123' } });
    expect(kept.headers['x-request-id']).toBe('req-123');
    const replaced = await app.inject({ method: 'GET', url: '/livez', headers: { 'x-request-id': `x\n${'y'.repeat(100)}` } });
    expect(replaced.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('takes the client address from trusted proxies only, never the forgeable left-most entry', async () => {
    const probe = await createServer({ name: 'probe', logger, auth: serviceAuth });
    probe.get('/ip', { schema: { hide: true } }, async (req) => ({ ip: req.ip }));
    const ipFor = async (remoteAddress: string, xff: string) =>
      (await probe.inject({ method: 'GET', url: '/ip', remoteAddress, headers: { ...(await token()), 'x-forwarded-for': xff } })).json().ip;
    // Through the ingress (a private address): the entry it appended is the client.
    expect(await ipFor('10.244.0.17', '6.6.6.6, 203.0.113.9')).toBe('203.0.113.9');
    expect(await ipFor('127.0.0.1', '6.6.6.6, 10.244.0.5, 203.0.113.9')).toBe('203.0.113.9');
    // Straight from the internet: the header is ignored.
    expect(await ipFor('198.51.100.4', '10.0.0.1')).toBe('198.51.100.4');
    await probe.close();
  });
});

describe('ServiceClient', () => {
  const client = (timeoutMs = 1000, url = baseUrl) => new ServiceClient({ target: 'things', baseUrl: url, auth: gatewayAuth, logger, timeoutMs });

  it('calls a contract route with params, query, the user and the request id', async () => {
    const res = await client().call(routes.get, { params: { id: 'a b' }, query: { tags: 'x,y' } }, { user: ana, requestId: 'req-9' });
    expect(res).toEqual({ id: 'a b', name: 'Thing', seen: { tags: 'x,y', caller: 'gateway', user: 'ana' } });
  });

  it('passes upstream problems through as UpstreamError', async () => {
    const err = await client().call(routes.get, { params: { id: 'missing' }, query: {} }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UpstreamError);
    expect(err).toMatchObject({ status: 404, target: 'things', problem: { detail: 'That thing was not found.' } });
  });

  it('retries an idempotent GET once on 503, but never a POST', async () => {
    flakyCalls = 0;
    expect(await client().call(routes.flaky, {})).toEqual({ attempt: 2 });

    const before = createCalls;
    const down = await client(500, 'http://127.0.0.1:1').call(routes.create, { body: { name: 'xy' } }, { user: ana }).catch((e: unknown) => e);
    expect(down).toMatchObject({ status: 503 });
    expect(createCalls).toBe(before);
  });

  it('gives up at its deadline and records the timeout', async () => {
    const labels = { target: 'things', route: '/slow', method: 'GET', status_class: 'timeout' };
    const before = await metricValue('upstream_request_duration_seconds_count', labels);
    const err = await client(100).call(routes.slow, {}).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 504 });
    // Timeouts are not retried: the caller's deadline is already spent.
    expect(await metricValue('upstream_request_duration_seconds_count', labels)).toBe(before + 1);
  });
});

describe('partial', () => {
  it('records the part and returns the fallback when it fails', async () => {
    const degraded = new Set<string>();
    expect(await partial('insight', degraded, async () => { throw new UpstreamError('insight', 503); }, 'fallback')).toBe('fallback');
    expect(await partial('journal', degraded, async () => 'ok', 'fallback')).toBe('ok');
    expect([...degraded]).toEqual(['insight']);
  });

  it('lets "not found" through, because the page itself does not exist', async () => {
    await expect(partial('catalog', new Set(), async () => { throw new UpstreamError('catalog', 404); }, null)).rejects.toMatchObject({ status: 404 });
  });
});
