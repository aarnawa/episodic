import { EventConsumer } from '@episodic/events';
import type { Logger, Redis } from '@episodic/service-kit';
import { uuidv7 } from '@episodic/service-kit';
import type { Db } from './app.ts';
import { mainThreadTitle } from './app.ts';
import { processedEvents, threads } from './db/schema.ts';

/** When a show is imported, its main threads (show-wide and one per episode) are made up front. */
export async function startConsumers(deps: { db: Db; redis: Redis; logger: Logger }): Promise<EventConsumer> {
  const { db } = deps;
  const consumer = new EventConsumer({
    redis: deps.redis,
    logger: deps.logger,
    group: 'discussion',
    streams: ['ev:catalog'],
    handlers: {
      'show.imported': async (p, env) => {
        await db.transaction(async (tx) => {
          const fresh = await tx.insert(processedEvents).values({ eventId: env.id }).onConflictDoNothing().returning();
          if (!fresh.length) return;
          const seasons = [...new Set(p.episodes.map((e) => e.season))];
          const rows = [
            { scope: 'show' as const, season: null, episode: null },
            ...seasons.map((season) => ({ scope: 'season' as const, season, episode: null })),
            ...p.episodes.map((e) => ({ scope: 'episode' as const, season: e.season, episode: e.number })),
          ].map((k) => ({ id: uuidv7(), showId: p.showId, kind: 'main' as const, title: mainThreadTitle(k.scope, k.season, k.episode), ...k }));
          for (let i = 0; i < rows.length; i += 500) {
            await tx.insert(threads).values(rows.slice(i, i + 500)).onConflictDoNothing();
          }
        });
      },
    },
  });
  await consumer.start();
  return consumer;
}
