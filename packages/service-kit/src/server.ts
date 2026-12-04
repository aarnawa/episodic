import type { AuthUser, BodyOf, ParamsOf, QueryOf, ResponseOf, RouteSpec } from '@episodic/contracts';
import fastifySwagger from '@fastify/swagger';
import Fastify, { LogController, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { InternalAuth, InternalIdentity } from './auth.ts';
import { HttpError, UpstreamError, forbidden, unauthorized } from './errors.ts';
import type { Logger } from './logger.ts';
import { httpDuration, httpRequests, registry, statusClass } from './metrics.ts';

declare module 'fastify' {
  interface FastifyRequest {
    identity: InternalIdentity | null;
  }
}

export type App = FastifyInstance<Server, IncomingMessage, ServerResponse, Logger, ZodTypeProvider>;

export interface ReadinessCheck {
  name: string;
  check: () => Promise<unknown>;
}

export interface ServerOptions {
  name: string;
  version?: string;
  logger: Logger;
  auth: InternalAuth;
  readiness?: ReadinessCheck[];
  /** Paths that skip internal-token checks (the gateway serves the public internet). */
  publicPrefix?: string;
  bodyLimit?: number;
  /**
   * Which peers may vouch for the client address via X-Forwarded-For (used by per-IP rate
   * limits). Defaults to loopback and private ranges, where the ingress proxy and the web
   * pods live; a client connecting from anywhere else is taken at its socket address.
   * `true` would believe the left-most entry, which any client can forge.
   */
  trustProxy?: boolean | string | string[];
}

/** Request ids from callers are kept only when short and plain; anything else gets a fresh one. */
const REQUEST_ID = /^[A-Za-z0-9._:-]{1,64}$/;

const OPS_PATHS = new Set(['/livez', '/readyz', '/metrics', '/openapi.json']);

/** A Fastify app with the house conventions: zod contracts, problem+json, metrics, health, OpenAPI. */
export async function createServer(opts: ServerOptions): Promise<App> {
  const app = Fastify({
    loggerInstance: opts.logger,
    genReqId: (req) => {
      const given = req.headers['x-request-id'];
      return typeof given === 'string' && REQUEST_ID.test(given) ? given : randomUUID();
    },
    // Off, so genReqId sees (and validates) the caller's x-request-id instead of Fastify taking it raw.
    requestIdHeader: false,
    // Our onResponse hook writes one line per request with the route template instead.
    logController: new LogController({ disableRequestLogging: true }),
    bodyLimit: opts.bodyLimit ?? 256 * 1024,
    trustProxy: opts.trustProxy ?? 'loopback,linklocal,uniquelocal',
  }).withTypeProvider<ZodTypeProvider>() as unknown as App;

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.decorateRequest('identity', null);

  await app.register(fastifySwagger, {
    openapi: {
      info: { title: `episodic ${opts.name}`, version: opts.version ?? '0.1.0' },
    },
    transform: jsonSchemaTransform,
  });

  let ready = true;
  app.decorate('markNotReady', () => {
    ready = false;
  });

  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-request-id', req.id);
    const path = req.url.split('?')[0] ?? '';
    if (OPS_PATHS.has(path) || (opts.publicPrefix && path.startsWith(opts.publicPrefix))) return;
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw unauthorized('Missing internal token.');
    try {
      req.identity = await opts.auth.verify(header.slice(7));
    } catch {
      throw unauthorized('Invalid internal token.');
    }
  });

  app.addHook('onResponse', async (req, reply) => {
    const route = req.routeOptions.url ?? 'unmatched';
    if (route === '/metrics' || route === '/livez' || route === '/readyz') return;
    const labels = { route, method: req.method, status_class: statusClass(reply.statusCode) };
    httpDuration.observe(labels, reply.elapsedTime / 1000);
    httpRequests.inc(labels);
    const level = reply.statusCode >= 500 ? 'error' : 'info';
    req.log[level](
      { method: req.method, route, status: reply.statusCode, ms: Math.round(reply.elapsedTime) },
      'request',
    );
  });

  app.setErrorHandler((err, req, reply) => {
    const instance = req.url;
    if (hasZodFastifySchemaValidationErrors(err)) {
      const problem = new HttpError(
        400,
        'Bad request',
        'Some fields need another look.',
        err.validation.map((v) => ({
          path: (v.instancePath ?? '').replace(/^\//, '').replaceAll('/', '.'),
          message: v.message ?? 'invalid',
        })),
      );
      return reply.code(400).type('application/problem+json').send(problem.toProblem(instance));
    }
    if (isResponseSerializationError(err)) {
      req.log.error({ issues: err.cause.issues, url: req.url }, 'response did not match its contract');
      return reply
        .code(500)
        .type('application/problem+json')
        .send(new HttpError(500, 'Internal error', 'Response did not match its contract.').toProblem(instance));
    }
    if (err instanceof HttpError) {
      if (err.retryAfter !== undefined) reply.header('retry-after', String(err.retryAfter));
      return reply.code(err.status).type('application/problem+json').send(err.toProblem(instance));
    }
    if (err instanceof UpstreamError) {
      const status = err.status >= 400 && err.status < 500 ? err.status : err.status === 504 ? 504 : 502;
      const problem = err.problem ?? new HttpError(status, 'Upstream error', `${err.target} is unavailable.`).toProblem();
      if (status >= 500) req.log.warn({ target: err.target, status: err.status }, 'upstream failure');
      return reply.code(status).type('application/problem+json').send({ ...problem, status, instance });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      return reply
        .code(status)
        .type('application/problem+json')
        .send(new HttpError(status, (err as Error).name || 'Bad request', (err as Error).message).toProblem(instance));
    }
    req.log.error({ err }, 'unhandled error');
    return reply
      .code(500)
      .type('application/problem+json')
      .send(new HttpError(500, 'Internal error', 'Something went wrong on our side.').toProblem(instance));
  });

  app.setNotFoundHandler((req, reply) =>
    reply
      .code(404)
      .type('application/problem+json')
      .send(new HttpError(404, 'Not found', `No route for ${req.method} ${req.url.split('?')[0]}.`).toProblem()),
  );

  app.get('/livez', { schema: { hide: true } }, async () => ({ status: 'ok' }));
  app.get('/readyz', { schema: { hide: true } }, async (_req, reply) => {
    if (!ready) return reply.code(503).send({ status: 'shutting-down' });
    const results = await Promise.allSettled((opts.readiness ?? []).map((r) => r.check()));
    const failed = results
      .map((r, i) => (r.status === 'rejected' ? opts.readiness?.[i]?.name : null))
      .filter(Boolean);
    if (failed.length) return reply.code(503).send({ status: 'unready', failed });
    return { status: 'ready' };
  });
  app.get('/metrics', { schema: { hide: true } }, async (_req, reply) => {
    reply.header('content-type', registry.contentType);
    return registry.metrics();
  });
  app.get('/openapi.json', { schema: { hide: true } }, async () => app.swagger());

  return app;
}

export interface HandlerContext<R extends RouteSpec> {
  params: ParamsOf<R>;
  query: QueryOf<R>;
  body: BodyOf<R>;
  user: AuthUser | null;
  caller: string | null;
  req: FastifyRequest;
  reply: FastifyReply;
}

export interface AuthedHandlerContext<R extends RouteSpec> extends HandlerContext<R> {
  user: AuthUser;
}

type Ctx<R extends RouteSpec> = R['auth'] extends 'user' | 'admin' ? AuthedHandlerContext<R> : HandlerContext<R>;

/** Register a route from its shared contract. The handler gets typed params, query, body and user. */
export function route<R extends RouteSpec>(
  app: App,
  spec: R,
  handler: (ctx: Ctx<R>) => Promise<ResponseOf<R>>,
): void {
  const status = spec.status ?? 200;
  app.route({
    method: spec.method,
    url: spec.path,
    schema: {
      summary: spec.summary,
      ...(spec.params ? { params: spec.params } : {}),
      ...(spec.query ? { querystring: spec.query } : {}),
      ...(spec.body ? { body: spec.body } : {}),
      response: { [status]: spec.response },
    },
    handler: async (req, reply) => {
      const identity = req.identity;
      const user = identity?.user ?? null;
      if ((spec.auth === 'user' || spec.auth === 'admin') && !user) throw unauthorized();
      if (spec.auth === 'admin' && user?.role !== 'admin') throw forbidden();
      const result = await handler({
        params: req.params as ParamsOf<R>,
        query: req.query as QueryOf<R>,
        body: req.body as BodyOf<R>,
        user,
        caller: identity?.caller ?? null,
        req,
        reply,
      } as Ctx<R>);
      reply.code(status);
      return result;
    },
  });
}
