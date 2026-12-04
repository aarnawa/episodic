import { sql } from 'drizzle-orm';
import { boolean, date, index, integer, pgSchema, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const journal = pgSchema('journal');

/** One row per watch: a diary entry, with an optional rating and review. Rewatches add rows. */
export const logs = journal.table(
  'logs',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    showId: uuid('show_id').notNull(),
    episodeId: uuid('episode_id').notNull(),
    season: integer('season').notNull(),
    episode: integer('episode').notNull(),
    watchedOn: date('watched_on').notNull(),
    rating: integer('rating'),
    liked: boolean('liked').notNull().default(false),
    rewatch: boolean('rewatch').notNull().default(false),
    review: text('review'),
    reviewHasSpoilers: boolean('review_has_spoilers').notNull().default(false),
    runtime: integer('runtime'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow().$defaultFn(() => new Date()),
  },
  (t) => [
    index('logs_user_watched_idx').on(t.userId, t.watchedOn.desc(), t.createdAt.desc()),
    index('logs_user_episode_idx').on(t.userId, t.episodeId, t.createdAt.desc()),
    index('logs_reviews_idx')
      .on(t.showId, t.season, t.episode, t.createdAt.desc())
      .where(sql`${t.review} is not null`),
  ],
);

/** Where each person is in each show: the last episode they have watched. */
export const progress = journal.table(
  'progress',
  {
    userId: uuid('user_id').notNull(),
    showId: uuid('show_id').notNull(),
    season: integer('season').notNull(),
    episode: integer('episode').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.showId] })],
);

export const activities = journal.table(
  'activities',
  {
    id: uuid('id').primaryKey(),
    actorId: uuid('actor_id').notNull(),
    verb: text('verb', { enum: ['logged', 'reviewed', 'posted', 'followed'] }).notNull(),
    showId: uuid('show_id'),
    episodeId: uuid('episode_id'),
    season: integer('season'),
    episode: integer('episode'),
    rating: integer('rating'),
    excerpt: text('excerpt'),
    /** The log, post or user the activity is about. */
    targetId: uuid('target_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow().$defaultFn(() => new Date()),
  },
  (t) => [index('activities_actor_idx').on(t.actorId, t.createdAt.desc()), index('activities_target_idx').on(t.targetId)],
);

/** A local copy of who follows whom, kept current from identity events, for the feed query. */
export const follows = journal.table(
  'follows',
  {
    followerId: uuid('follower_id').notNull(),
    followeeId: uuid('followee_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.followerId, t.followeeId] })],
);

export const processedEvents = journal.table('processed_events', {
  eventId: uuid('event_id').primaryKey(),
  processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow(),
});

export type LogRow = typeof logs.$inferSelect;
export type ActivityRow = typeof activities.$inferSelect;
export type ProgressRow = typeof progress.$inferSelect;
