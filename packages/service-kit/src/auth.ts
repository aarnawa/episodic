import type { AuthUser, Role } from '@episodic/contracts';
import { SignJWT, jwtVerify } from 'jose';

const ISSUER = 'episodic';
const AUDIENCE = 'episodic-internal';
const TTL_SECONDS = 60;
const REUSE_FOR_MS = 30_000;

export interface InternalIdentity {
  /** The service that made the call (gateway, insight, …). */
  caller: string;
  /** The end user the call is made for, when there is one. */
  user: AuthUser | null;
}

/**
 * Short-lived HS256 tokens between services. The gateway signs one per user per
 * request; services verify it and trust the user claims. Tokens are reused for 30s
 * so signing stays off the hot path.
 */
export class InternalAuth {
  readonly #key: Uint8Array;
  readonly #service: string;
  readonly #cache = new Map<string, { token: string; until: number }>();

  constructor(secret: string, service: string) {
    this.#key = new TextEncoder().encode(secret);
    this.#service = service;
  }

  async sign(user: AuthUser | null = null): Promise<string> {
    const cacheKey = user ? `${user.id}:${user.role}:${user.handle}` : '-';
    const now = Date.now();
    const hit = this.#cache.get(cacheKey);
    if (hit && hit.until > now) return hit.token;

    const jwt = new SignJWT({
      svc: this.#service,
      ...(user ? { handle: user.handle, role: user.role } : {}),
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${TTL_SECONDS}s`);
    if (user) jwt.setSubject(user.id);
    const token = await jwt.sign(this.#key);

    if (this.#cache.size > 5000) this.#cache.clear();
    this.#cache.set(cacheKey, { token, until: now + REUSE_FOR_MS });
    return token;
  }

  async verify(token: string): Promise<InternalIdentity> {
    const { payload } = await jwtVerify(token, this.#key, { issuer: ISSUER, audience: AUDIENCE });
    const caller = typeof payload.svc === 'string' ? payload.svc : 'unknown';
    if (!payload.sub) return { caller, user: null };
    return {
      caller,
      user: {
        id: payload.sub,
        handle: String(payload.handle),
        role: (payload.role === 'admin' ? 'admin' : 'member') satisfies Role,
      },
    };
  }
}
