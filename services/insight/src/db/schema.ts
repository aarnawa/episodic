import type { OverviewContent } from '@episodic/contracts';
import { index, integer, jsonb, numeric, pgSchema, real, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

export const insight = pgSchema('insight');

/**
 * One row per overview scope: an episode, a season, or a show "through season N".
 * Counters decide when an overview is (re)written.
 */
export const scopes = insight.table(
  'scopes',
  {
    /** e:<show>:<season>:<episode> | s:<show>:<season> | sh:<show>:<throughSeason> */
    key: text('key').primaryKey(),
    showId: uuid('show_id').notNull(),
    scope: text('scope', { enum: ['episode', 'season', 'show'] }).notNull(),
    season: integer('season'),
    episode: integer('episode'),
    throughSeason: integer('through_season'),
    /** Posts and reviews seen in this scope. */
    totalInputs: integer('total_inputs').notNull().default(0),
    /** Posts and reviews since the last overview was written. */
    newInputs: integer('new_inputs').notNull().default(0),
    lastInputCount: integer('last_input_count').notNull().default(0),
    lastGeneratedAt: timestamp('last_generated_at', { withTimezone: true }),
    queuedAt: timestamp('queued_at', { withTimezone: true }),
  },
  (t) => [index('scopes_show_idx').on(t.showId, t.scope)],
);

export const overviews = insight.table(
  'overviews',
  {
    id: uuid('id').primaryKey(),
    key: text('key').notNull(),
    scope: text('scope', { enum: ['episode', 'season', 'show'] }).notNull(),
    showId: uuid('show_id').notNull(),
    season: integer('season'),
    episode: integer('episode'),
    throughSeason: integer('through_season').notNull(),
    throughEpisode: integer('through_episode').notNull(),
    version: integer('version').notNull(),
    content: jsonb('content').$type<OverviewContent>().notNull(),
    provider: text('provider', { enum: ['claude', 'preview'] }).notNull(),
    model: text('model').notNull(),
    inputPosts: integer('input_posts').notNull(),
    totalPosts: integer('total_posts').notNull(),
    inputReviews: integer('input_reviews').notNull(),
    citationValidity: real('citation_validity').notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    cacheReadTokens: integer('cache_read_tokens').notNull().default(0),
    cacheWriteTokens: integer('cache_write_tokens').notNull().default(0),
    costUsd: numeric('cost_usd', { precision: 10, scale: 6, mode: 'number' }).notNull().default(0),
    generatedAt: timestamp('generated_at', { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex('overviews_key_version_key').on(t.key, t.version), index('overviews_show_idx').on(t.showId)],
);

export const processedEvents = insight.table('processed_events', {
  eventId: uuid('event_id').primaryKey(),
  processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow(),
});

export type ScopeRow = typeof scopes.$inferSelect;
export type OverviewRow = typeof overviews.$inferSelect;
