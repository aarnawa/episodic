import { sql } from 'drizzle-orm';
import { date, index, integer, pgSchema, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

export const catalog = pgSchema('catalog');

const ratingColumns = {
  /** Sum and count of 1–10 ratings; the average is sum / count. */
  ratingSum: integer('rating_sum').notNull().default(0),
  ratingCount: integer('rating_count').notNull().default(0),
};

export const shows = catalog.table(
  'shows',
  {
    id: uuid('id').primaryKey(),
    tvmazeId: integer('tvmaze_id').notNull(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    network: text('network'),
    premiered: date('premiered'),
    status: text('status').notNull(),
    genres: text('genres').array().notNull().default(sql`'{}'::text[]`),
    summary: text('summary'),
    posterUrl: text('poster_url'),
    backdropUrl: text('backdrop_url'),
    runtime: integer('runtime'),
    officialSite: text('official_site'),
    /** TVmaze's popularity weight (0–100), blended with local activity for "popular". */
    weight: integer('weight').notNull().default(0),
    ...ratingColumns,
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('shows_tvmaze_key').on(t.tvmazeId),
    uniqueIndex('shows_slug_key').on(t.slug),
    index('shows_name_trgm').using('gin', sql`lower(${t.name}) gin_trgm_ops`),
  ],
);

export const episodes = catalog.table(
  'episodes',
  {
    id: uuid('id').primaryKey(),
    showId: uuid('show_id')
      .notNull()
      .references(() => shows.id, { onDelete: 'cascade' }),
    tvmazeId: integer('tvmaze_id').notNull(),
    season: integer('season').notNull(),
    number: integer('number').notNull(),
    name: text('name').notNull(),
    airdate: date('airdate'),
    airstamp: timestamp('airstamp', { withTimezone: true }),
    runtime: integer('runtime'),
    summary: text('summary'),
    stillUrl: text('still_url'),
    ...ratingColumns,
    /** Ratings at each step: index 0 = rating 1 … index 9 = rating 10. */
    histogram: integer('histogram')
      .array()
      .notNull()
      .default(sql`'{0,0,0,0,0,0,0,0,0,0}'::int[]`),
  },
  (t) => [
    uniqueIndex('episodes_tvmaze_key').on(t.tvmazeId),
    uniqueIndex('episodes_position_key').on(t.showId, t.season, t.number),
    index('episodes_airstamp_idx').on(t.airstamp),
  ],
);

/** Events whose effects are already applied, so a redelivery never double-counts a rating. */
export const processedEvents = catalog.table('processed_events', {
  eventId: uuid('event_id').primaryKey(),
  processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow(),
});

export type ShowRow = typeof shows.$inferSelect;
export type EpisodeRow = typeof episodes.$inferSelect;
