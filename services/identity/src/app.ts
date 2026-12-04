import { identityRoutes as r, type Me, type PublicUser, type UserLite } from '@episodic/contracts';
import type { EventPublisher } from '@episodic/events';
import {
  conflict,
  counter,
  createServer,
  decodeCursor,
  encodeCursor,
  notFound,
  route,
  unauthorized,
  uuidv7,
  type App,
  type InternalAuth,
  type Logger,
  type ReadinessCheck,
} from '@episodic/service-kit';
import { hash, verify, type Options as ArgonOptions } from '@node-rs/argon2';
import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from './db/schema.ts';
import { follows, users, type UserRow } from './db/schema.ts';

export interface Deps {
  db: NodePgDatabase<typeof schema>;
  events: EventPublisher;
  auth: InternalAuth;
  logger: Logger;
  readiness?: ReadinessCheck[];
  adminHandles?: string[];
}

const registrations = counter({ name: 'identity_registrations_total', help: 'Accounts created' });
const logins = counter({
  name: 'identity_credential_checks_total',
  help: 'Password checks, by outcome (ok, wrong_password, unknown_email)',
  labelNames: ['outcome'] as const,
});

// OWASP-recommended Argon2id settings: 19 MiB memory, 2 iterations.
// algorithm 2 = Argon2id (the package exports it as a const enum, which erasable TS can't import).
const ARGON: ArgonOptions = { algorithm: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 };
// Verified when an email is unknown, so the response takes as long as a real check.
let dummyHash: Promise<string> | null = null;

const hueFor = (handle: string) => {
  let h = 0;
  for (const ch of handle) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
};

const toPublic = (u: UserRow): PublicUser => ({
  id: u.id,
  handle: u.handle,
  displayName: u.displayName,
  avatarHue: u.avatarHue,
  bio: u.bio,
  createdAt: u.createdAt.toISOString(),
  followers: u.followers,
  following: u.following,
});

const toMe = (u: UserRow): Me => ({ ...toPublic(u), email: u.email, role: u.role });
const toLite = (u: Pick<UserRow, 'id' | 'handle' | 'displayName' | 'avatarHue'>): UserLite => ({
  id: u.id,
  handle: u.handle,
  displayName: u.displayName,
  avatarHue: u.avatarHue,
});

const isUniqueViolation = (err: unknown, constraint: string) => {
  const e = (err as { cause?: { code?: string; constraint?: string } }).cause ?? (err as { code?: string; constraint?: string });
  return e?.code === '23505' && e.constraint === constraint;
};

export async function buildApp(deps: Deps): Promise<App> {
  const { db, events } = deps;
  const app = await createServer({ name: 'identity', logger: deps.logger, auth: deps.auth, readiness: deps.readiness });
  const admins = new Set(deps.adminHandles ?? []);

  const byId = async (id: string) => {
    const [u] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!u) throw notFound('That user');
    return u;
  };

  route(app, r.register, async ({ body }) => {
    const id = uuidv7();
    const passwordHash = await hash(body.password, ARGON);
    try {
      const [u] = await db
        .insert(users)
        .values({
          id,
          email: body.email,
          handle: body.handle,
          displayName: body.displayName,
          passwordHash,
          avatarHue: hueFor(body.handle),
          role: admins.has(body.handle) ? 'admin' : 'member',
        })
        .returning();
      registrations.inc();
      await events.publish('user.registered', { userId: id, handle: body.handle });
      return { user: toMe(u!) };
    } catch (err) {
      if (isUniqueViolation(err, 'users_email_key')) throw conflict('An account with that email already exists.');
      if (isUniqueViolation(err, 'users_handle_key')) throw conflict('That handle is taken. Try another.');
      throw err;
    }
  });

  route(app, r.verifyCredentials, async ({ body }) => {
    const [u] = await db.select().from(users).where(sql`lower(${users.email}) = ${body.email}`).limit(1);
    if (!u) {
      dummyHash ??= hash('not-a-real-password', ARGON);
      await verify(await dummyHash, body.password).catch(() => false);
      logins.inc({ outcome: 'unknown_email' });
      throw unauthorized('That email and password don’t match.');
    }
    const ok = await verify(u.passwordHash, body.password).catch(() => false);
    if (!ok) {
      logins.inc({ outcome: 'wrong_password' });
      throw unauthorized('That email and password don’t match.');
    }
    logins.inc({ outcome: 'ok' });
    return { user: toMe(u) };
  });

  route(app, r.me, async ({ user }) => toMe(await byId(user.id)));

  route(app, r.updateMe, async ({ user, body }) => {
    const patch: Partial<typeof users.$inferInsert> = {};
    if (body.displayName !== undefined) patch.displayName = body.displayName;
    if (body.bio !== undefined) patch.bio = body.bio;
    if (Object.keys(patch).length) await db.update(users).set(patch).where(eq(users.id, user.id));
    return toMe(await byId(user.id));
  });

  route(app, r.byHandle, async ({ params, user }) => {
    const [u] = await db.select().from(users).where(eq(users.handle, params.handle)).limit(1);
    if (!u) throw notFound('That user');
    let isFollowing = false;
    if (user && user.id !== u.id) {
      const [f] = await db
        .select({ one: sql`1` })
        .from(follows)
        .where(and(eq(follows.followerId, user.id), eq(follows.followeeId, u.id)))
        .limit(1);
      isFollowing = Boolean(f);
    }
    return { ...toPublic(u), isFollowing };
  });

  route(app, r.many, async ({ query }) => {
    if (!query.ids.length) return { items: [] };
    const rows = await db
      .select({ id: users.id, handle: users.handle, displayName: users.displayName, avatarHue: users.avatarHue })
      .from(users)
      .where(inArray(users.id, [...new Set(query.ids)]));
    return { items: rows.map(toLite) };
  });

  route(app, r.follow, async ({ params, user }) => {
    if (params.id === user.id) throw conflict('You can’t follow yourself.');
    await byId(params.id);
    const inserted = await db.transaction(async (tx) => {
      const rows = await tx
        .insert(follows)
        .values({ followerId: user.id, followeeId: params.id })
        .onConflictDoNothing()
        .returning({ followerId: follows.followerId });
      if (!rows.length) return false;
      await tx.update(users).set({ following: sql`${users.following} + 1` }).where(eq(users.id, user.id));
      await tx.update(users).set({ followers: sql`${users.followers} + 1` }).where(eq(users.id, params.id));
      return true;
    });
    if (inserted) await events.publish('user.followed', { followerId: user.id, followeeId: params.id });
    return { ok: true as const };
  });

  route(app, r.unfollow, async ({ params, user }) => {
    const removed = await db.transaction(async (tx) => {
      const rows = await tx
        .delete(follows)
        .where(and(eq(follows.followerId, user.id), eq(follows.followeeId, params.id)))
        .returning({ followerId: follows.followerId });
      if (!rows.length) return false;
      await tx.update(users).set({ following: sql`greatest(${users.following} - 1, 0)` }).where(eq(users.id, user.id));
      await tx.update(users).set({ followers: sql`greatest(${users.followers} - 1, 0)` }).where(eq(users.id, params.id));
      return true;
    });
    if (removed) await events.publish('user.unfollowed', { followerId: user.id, followeeId: params.id });
    return { ok: true as const };
  });

  route(app, r.following, async ({ params, query }) => {
    const cursor = decodeCursor<{ at: string }>(query.cursor);
    const rows = await db
      .select({
        id: users.id,
        handle: users.handle,
        displayName: users.displayName,
        avatarHue: users.avatarHue,
        at: follows.createdAt,
      })
      .from(follows)
      .innerJoin(users, eq(users.id, follows.followeeId))
      .where(and(eq(follows.followerId, params.id), cursor ? lt(follows.createdAt, new Date(cursor.at)) : undefined))
      .orderBy(desc(follows.createdAt))
      .limit(query.limit + 1);
    const items = rows.slice(0, query.limit);
    const last = items.at(-1);
    return {
      items: items.map(toLite),
      nextCursor: rows.length > query.limit && last ? encodeCursor({ at: last.at.toISOString() }) : null,
    };
  });

  route(app, r.followingIds, async ({ params }) => {
    const rows = await db
      .select({ id: follows.followeeId })
      .from(follows)
      .where(eq(follows.followerId, params.id))
      .limit(5000);
    return { ids: rows.map((x) => x.id) };
  });

  return app;
}
