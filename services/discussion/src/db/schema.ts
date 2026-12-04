import { sql } from 'drizzle-orm';
import { boolean, index, integer, pgSchema, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

export const discussion = pgSchema('discussion');

const createdAt = () =>
  timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$defaultFn(() => new Date());

export const threads = discussion.table(
  'threads',
  {
    id: uuid('id').primaryKey(),
    showId: uuid('show_id').notNull(),
    scope: text('scope', { enum: ['show', 'season', 'episode'] }).notNull(),
    season: integer('season'),
    episode: integer('episode'),
    /** Each show, season and episode has one "main" thread; people can start their own. */
    kind: text('kind', { enum: ['main', 'user'] }).notNull(),
    title: text('title').notNull(),
    authorId: uuid('author_id'),
    postCount: integer('post_count').notNull().default(0),
    lastPostAt: timestamp('last_post_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('threads_main_key')
      .on(t.showId, t.scope, sql`coalesce(${t.season}, -1)`, sql`coalesce(${t.episode}, -1)`)
      .where(sql`${t.kind} = 'main'`),
    index('threads_show_active_idx').on(t.showId, t.lastPostAt.desc()),
  ],
);

export const posts = discussion.table(
  'posts',
  {
    id: uuid('id').primaryKey(),
    threadId: uuid('thread_id')
      .notNull()
      .references(() => threads.id, { onDelete: 'cascade' }),
    parentId: uuid('parent_id'),
    /** The top-level post this one hangs under (itself, for top-level posts). */
    rootId: uuid('root_id').notNull(),
    depth: smallint('depth').notNull(),
    authorId: uuid('author_id').notNull(),
    body: text('body').notNull(),
    html: text('html').notNull(),
    score: integer('score').notNull().default(0),
    upvotes: integer('upvotes').notNull().default(0),
    downvotes: integer('downvotes').notNull().default(0),
    replyCount: integer('reply_count').notNull().default(0),
    mentionsLater: boolean('mentions_later').notNull().default(false),
    state: text('state', { enum: ['visible', 'deleted', 'hidden'] }).notNull().default('visible'),
    reportCount: integer('report_count').notNull().default(0),
    createdAt: createdAt(),
    editedAt: timestamp('edited_at', { withTimezone: true }),
  },
  (t) => [
    index('posts_thread_top_idx').on(t.threadId, t.score.desc()).where(sql`${t.parentId} is null`),
    index('posts_root_idx').on(t.rootId, t.createdAt),
    index('posts_created_idx').on(t.createdAt.desc()),
  ],
);

export const votes = discussion.table(
  'votes',
  {
    postId: uuid('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull(),
    value: smallint('value').notNull(),
  },
  (t) => [primaryKey({ columns: [t.postId, t.userId] })],
);

export const reports = discussion.table(
  'reports',
  {
    postId: uuid('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    reporterId: uuid('reporter_id').notNull(),
    reason: text('reason', { enum: ['spoiler', 'abuse', 'spam', 'other'] }).notNull(),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.postId, t.reporterId] })],
);

export const processedEvents = discussion.table('processed_events', {
  eventId: uuid('event_id').primaryKey(),
  processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow(),
});

export type ThreadRow = typeof threads.$inferSelect;
export type PostRow = typeof posts.$inferSelect;
