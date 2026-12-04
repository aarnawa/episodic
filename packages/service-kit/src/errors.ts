import type { Problem } from '@episodic/contracts';

/** An error that becomes an RFC 9457 problem response. */
export class HttpError extends Error {
  readonly status: number;
  readonly title: string;
  readonly detail: string | undefined;
  readonly errors: Problem['errors'];
  /** Seconds until it is worth trying again; sent as `Retry-After`. */
  readonly retryAfter: number | undefined;

  constructor(status: number, title: string, detail?: string, errors?: Problem['errors'], retryAfter?: number) {
    super(detail ?? title);
    this.status = status;
    this.title = title;
    this.detail = detail;
    this.errors = errors;
    this.retryAfter = retryAfter;
  }

  toProblem(instance?: string): Problem {
    return {
      type: `https://episodic.dev/problems/${this.status}`,
      title: this.title,
      status: this.status,
      ...(this.detail ? { detail: this.detail } : {}),
      ...(instance ? { instance } : {}),
      ...(this.errors ? { errors: this.errors } : {}),
    };
  }
}

export const badRequest = (detail: string, errors?: Problem['errors']) =>
  new HttpError(400, 'Bad request', detail, errors);
export const unauthorized = (detail = 'Sign in to do that.') => new HttpError(401, 'Unauthorized', detail);
export const forbidden = (detail = "You can't do that.") => new HttpError(403, 'Forbidden', detail);
export const notFound = (what: string) => new HttpError(404, 'Not found', `${what} was not found.`);
export const conflict = (detail: string) => new HttpError(409, 'Conflict', detail);
export const tooManyRequests = (detail: string, retryAfterSeconds = 10) =>
  new HttpError(429, 'Too many requests', detail, undefined, Math.max(1, Math.ceil(retryAfterSeconds)));
export const unavailable = (detail: string) => new HttpError(503, 'Service unavailable', detail);

/** A call to another service failed. Carries the upstream problem when there was one. */
export class UpstreamError extends Error {
  readonly target: string;
  readonly status: number;
  readonly problem: Problem | undefined;

  constructor(target: string, status: number, problem?: Problem, cause?: unknown) {
    super(`${target} responded ${status}${problem?.detail ? `: ${problem.detail}` : ''}`, { cause });
    this.target = target;
    this.status = status;
    this.problem = problem;
  }
}
