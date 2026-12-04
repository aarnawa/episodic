import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from './db/schema.ts';
import { episodes, processedEvents, shows } from './db/schema.ts';

export interface RatingChange {
  eventId: string;
  showId: string;
  episodeId: string;
  /** Rating to add (1–10), or null. */
  add: number | null;
  /** Rating to take away (1–10), or null. */
  remove: number | null;
}

const slot = (rating: number) => {
  if (!Number.isInteger(rating) || rating < 1 || rating > 10) throw new Error(`rating out of range: ${rating}`);
  // Postgres arrays are 1-based, and slot n holds the count of rating n.
  return sql.raw(String(rating));
};

/**
 * Apply one rating change to the episode and show aggregates, exactly once per event:
 * the event id is recorded in the same transaction, so a redelivery changes nothing.
 * Returns false when the event was already applied.
 */
export async function applyRatingChange(db: NodePgDatabase<typeof schema>, change: RatingChange): Promise<boolean> {
  return db.transaction(async (tx) => {
    const fresh = await tx
      .insert(processedEvents)
      .values({ eventId: change.eventId })
      .onConflictDoNothing()
      .returning({ id: processedEvents.eventId });
    if (!fresh.length) return false;
    const { add, remove } = change;
    if (add === remove) return true;

    const sumDelta = (add ?? 0) - (remove ?? 0);
    const countDelta = (add !== null ? 1 : 0) - (remove !== null ? 1 : 0);
    const bump = (h: ReturnType<typeof slot>, by: 1 | -1) =>
      tx.execute(
        sql`update ${episodes} set histogram[${h}] = greatest(histogram[${h}] + ${by}, 0) where id = ${change.episodeId}`,
      );

    await tx.execute(
      sql`update ${episodes}
          set rating_sum = greatest(rating_sum + ${sumDelta}, 0),
              rating_count = greatest(rating_count + ${countDelta}, 0)
          where id = ${change.episodeId}`,
    );
    if (add !== null) await bump(slot(add), 1);
    if (remove !== null) await bump(slot(remove), -1);
    await tx.execute(
      sql`update ${shows}
          set rating_sum = greatest(rating_sum + ${sumDelta}, 0),
              rating_count = greatest(rating_count + ${countDelta}, 0)
          where id = ${change.showId}`,
    );
    return true;
  });
}
