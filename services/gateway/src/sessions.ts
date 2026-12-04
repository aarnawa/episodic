import type { AuthUser } from '@episodic/contracts';
import type { Redis } from '@episodic/service-kit';
import { createHash, randomBytes } from 'node:crypto';

export const SESSION_COOKIE = 'ep_session';

interface Stored extends AuthUser {
  createdAt: string;
}

/**
 * Opaque session ids in an httpOnly cookie; the session lives in Redis. Redis keys hold
 * a hash of the id, so a Redis dump does not contain usable session tokens.
 */
export class Sessions {
  readonly #redis: Redis;
  readonly #ttl: number;

  constructor(redis: Redis, ttlDays: number) {
    this.#redis = redis;
    this.#ttl = ttlDays * 86_400;
  }

  get ttlSeconds(): number {
    return this.#ttl;
  }

  #key(id: string) {
    return `sess:${createHash('sha256').update(id).digest('base64url')}`;
  }

  async create(user: AuthUser): Promise<string> {
    const id = randomBytes(32).toString('base64url');
    const value: Stored = { id: user.id, handle: user.handle, role: user.role, createdAt: new Date().toISOString() };
    await this.#redis.set(this.#key(id), JSON.stringify(value), 'EX', this.#ttl);
    return id;
  }

  /** The signed-in user, sliding the expiry forward on use. */
  async get(id: string | undefined): Promise<AuthUser | null> {
    if (!id || id.length > 100) return null;
    const key = this.#key(id);
    const raw = await this.#redis.getex(key, 'EX', this.#ttl);
    if (!raw) return null;
    const s = JSON.parse(raw) as Stored;
    return { id: s.id, handle: s.handle, role: s.role };
  }

  async destroy(id: string | undefined): Promise<void> {
    if (id) await this.#redis.del(this.#key(id));
  }
}
