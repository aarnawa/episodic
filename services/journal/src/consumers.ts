import { EventConsumer } from '@episodic/events';
import { uuidv7, type Logger, type Redis } from '@episodic/service-kit';
import { and, eq } from 'drizzle-orm';
import type { Db } from './app.ts';
import { activities, follows, processedEvents } from './db/schema.ts';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Run `apply` once per event id, in one transaction with the marker that records it. */
async function once(db: Db, eventId: string, apply: (tx: Tx) => Promise<void>): Promise<void> {
  await db.transaction(async (tx) => {
    const fresh = await tx.insert(processedEvents).values({ eventId }).onConflictDoNothing().returning();
    if (fresh.length) await apply(tx);
  });
}

/**
 * Keeps the feed's inputs current: who follows whom (from identity) and forum posts
 * as activity (from discussion).
 */
export async function startConsumers(deps: { db: Db; redis: Redis; logger: Logger }): Promise<EventConsumer> {
  const { db } = deps;
  const consumer = new EventConsumer({
    redis: deps.redis,
    logger: deps.logger,
    group: 'journal',
    streams: ['ev:identity', 'ev:discussion'],
    handlers: {
      'user.followed': (p, env) =>
        once(db, env.id, async (tx) => {
          await tx.insert(follows).values({ followerId: p.followerId, followeeId: p.followeeId }).onConflictDoNothing();
          await tx.insert(activities).values({
            id: uuidv7(),
            actorId: p.followerId,
            verb: 'followed',
            targetId: p.followeeId,
            createdAt: new Date(env.occurredAt),
          });
        }),
      'user.unfollowed': (p, env) =>
        once(db, env.id, async (tx) => {
          await tx.delete(follows).where(and(eq(follows.followerId, p.followerId), eq(follows.followeeId, p.followeeId)));
          await tx
            .delete(activities)
            .where(
              and(eq(activities.actorId, p.followerId), eq(activities.verb, 'followed'), eq(activities.targetId, p.followeeId)),
            );
        }),
      'post.created': (p, env) =>
        once(db, env.id, async (tx) => {
          await tx.insert(activities).values({
            id: uuidv7(),
            actorId: p.authorId,
            verb: 'posted',
            showId: p.showId,
            season: p.season,
            episode: p.episode,
            excerpt: p.excerpt,
            targetId: p.postId,
            createdAt: new Date(env.occurredAt),
          });
        }),
      'post.deleted': (p, env) =>
        once(db, env.id, async (tx) => {
          await tx.delete(activities).where(eq(activities.targetId, p.postId));
        }),
    },
  });
  await consumer.start();
  return consumer;
}
