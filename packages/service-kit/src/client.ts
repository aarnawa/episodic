import { fillPath, type AuthUser, type ClientArgs, type Problem, type ResponseOf, type RouteSpec } from '@episodic/contracts';
import type { InternalAuth } from './auth.ts';
import { UpstreamError } from './errors.ts';
import type { Logger } from './logger.ts';
import { statusClass, upstreamDuration } from './metrics.ts';

export interface CallOptions {
  user?: AuthUser | null;
  timeoutMs?: number;
  requestId?: string;
  signal?: AbortSignal;
}

export interface ServiceClientOptions {
  target: string;
  baseUrl: string;
  auth: InternalAuth;
  logger?: Logger;
  timeoutMs?: number;
}

const serializeQuery = (query: Record<string, unknown> | undefined): string => {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    params.set(key, Array.isArray(value) ? value.join(',') : String(value));
  }
  const s = params.toString();
  return s ? `?${s}` : '';
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Typed client for another service's contract routes. Each call has its own deadline,
 * idempotent GETs retry once on network errors and 502/503, and every call is measured
 * in `upstream_request_duration_seconds`.
 */
export class ServiceClient {
  readonly target: string;
  readonly #baseUrl: string;
  readonly #auth: InternalAuth;
  readonly #timeoutMs: number;
  readonly #logger: Logger | undefined;

  constructor(opts: ServiceClientOptions) {
    this.target = opts.target;
    this.#baseUrl = opts.baseUrl.replace(/\/$/, '');
    this.#auth = opts.auth;
    this.#timeoutMs = opts.timeoutMs ?? 2000;
    this.#logger = opts.logger;
  }

  async call<R extends RouteSpec>(spec: R, args: ClientArgs<R>, opts: CallOptions = {}): Promise<ResponseOf<R>> {
    const url =
      this.#baseUrl +
      fillPath(spec.path, args.params as Record<string, unknown> | undefined) +
      serializeQuery(args.query as Record<string, unknown> | undefined);
    const token = await this.#auth.sign(opts.user ?? null);
    const headers: Record<string, string> = { authorization: `Bearer ${token}`, accept: 'application/json' };
    if (opts.requestId) headers['x-request-id'] = opts.requestId;
    let body: string | undefined;
    if (args.body !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(args.body);
    }

    const attempts = spec.method === 'GET' ? 2 : 1;
    let lastError: unknown;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      const end = upstreamDuration.startTimer({ target: this.target, route: spec.path, method: spec.method });
      try {
        const timeout = AbortSignal.timeout(opts.timeoutMs ?? this.#timeoutMs);
        const signal = opts.signal ? AbortSignal.any([timeout, opts.signal]) : timeout;
        const res = await fetch(url, { method: spec.method, headers, body, signal });
        end({ status_class: statusClass(res.status) });
        if (res.ok) {
          return (res.status === 204 ? undefined : await res.json()) as ResponseOf<R>;
        }
        const problem = (await res.json().catch(() => undefined)) as Problem | undefined;
        const error = new UpstreamError(this.target, res.status, problem);
        if ((res.status === 502 || res.status === 503) && attempt < attempts) {
          lastError = error;
          await sleep(50 + Math.random() * 100);
          continue;
        }
        throw error;
      } catch (err) {
        if (err instanceof UpstreamError) throw err;
        const timedOut = err instanceof DOMException && err.name === 'TimeoutError';
        end({ status_class: timedOut ? 'timeout' : 'error' });
        lastError = new UpstreamError(this.target, timedOut ? 504 : 503, undefined, err);
        if (attempt < attempts && !timedOut) {
          await sleep(50 + Math.random() * 100);
          continue;
        }
        this.#logger?.warn({ target: this.target, route: spec.path, err: String(err) }, 'upstream call failed');
        throw lastError;
      }
    }
    throw lastError;
  }
}

/**
 * Run a page part with its own failure boundary: on error, record which part was
 * lost and return the fallback so the rest of the page still renders.
 */
export async function partial<T, F>(
  part: string,
  degraded: Set<string>,
  run: () => Promise<T>,
  fallback: F,
  logger?: Logger,
): Promise<T | F> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof UpstreamError && err.status === 404) throw err;
    degraded.add(part);
    logger?.warn({ part, err: err instanceof Error ? err.message : String(err) }, 'page part degraded');
    return fallback;
  }
}
