import type { z } from 'zod';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * Who may call a route.
 * - none: anyone, no user needed
 * - optional: user attached when signed in
 * - user: a signed-in user is required
 * - admin: a signed-in admin is required
 * - internal: only other services (never routed from the gateway's public surface)
 */
export type RouteAuth = 'none' | 'optional' | 'user' | 'admin' | 'internal';

export interface RouteSpec {
  method: HttpMethod;
  path: string;
  summary: string;
  auth: RouteAuth;
  status?: number;
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodType;
  response: z.ZodType;
}

/** Identity helper that keeps literal types, so handlers and clients infer from one definition. */
export const defineRoute = <const R extends RouteSpec>(route: R): R => route;

type Infer<T, Fallback> = T extends z.ZodType ? z.output<T> : Fallback;
type Input<T, Fallback> = T extends z.ZodType ? z.input<T> : Fallback;

export type ParamsOf<R extends RouteSpec> = Infer<R['params'], Record<string, never>>;
export type QueryOf<R extends RouteSpec> = Infer<R['query'], Record<string, never>>;
export type BodyOf<R extends RouteSpec> = Infer<R['body'], undefined>;
export type ResponseOf<R extends RouteSpec> = z.output<R['response']>;

export type ClientArgs<R extends RouteSpec> = (R['params'] extends z.ZodType
  ? { params: Input<R['params'], never> }
  : { params?: undefined }) &
  (R['query'] extends z.ZodType ? { query?: Input<R['query'], never> } : { query?: undefined }) &
  (R['body'] extends z.ZodType ? { body: Input<R['body'], never> } : { body?: undefined });

export const fillPath = (path: string, params: Record<string, unknown> | undefined): string =>
  path.replace(/:([A-Za-z0-9_]+)/g, (_, key: string) => {
    const value = params?.[key];
    if (value === undefined || value === null) throw new Error(`missing path param ${key}`);
    return encodeURIComponent(String(value));
  });
