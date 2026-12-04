import { z } from 'zod';
import { Id, IdList, IsoDate, IsoDateTime, Ok, PageQuery, Position, Rating, page } from './common.ts';
import { defineRoute } from './route.ts';

export const LogEntry = z.object({
  id: Id,
  userId: Id,
  showId: Id,
  episodeId: Id,
  season: z.number().int(),
  episode: z.number().int(),
  watchedOn: IsoDate,
  rating: Rating.nullable(),
  liked: z.boolean(),
  rewatch: z.boolean(),
  review: z.string().nullable(),
  reviewHasSpoilers: z.boolean(),
  createdAt: IsoDateTime,
});
export type LogEntry = z.infer<typeof LogEntry>;

export const LogBody = z.object({
  showId: Id,
  episodeId: Id,
  season: z.number().int().min(0),
  episode: z.number().int().min(0),
  runtime: z.number().int().min(0).max(600).nullable().default(null),
  watchedOn: IsoDate.optional(),
  rating: Rating.nullable().default(null),
  liked: z.boolean().default(false),
  rewatch: z.boolean().default(false),
  review: z.string().trim().max(5000).nullable().default(null),
  reviewHasSpoilers: z.boolean().default(false),
});
export type LogBody = z.infer<typeof LogBody>;

export const Progress = Position.extend({ showId: Id, updatedAt: IsoDateTime });
export type Progress = z.infer<typeof Progress>;

export const ActivityVerb = z.enum(['logged', 'reviewed', 'posted', 'followed']);

export const Activity = z.object({
  id: Id,
  actorId: Id,
  verb: ActivityVerb,
  showId: Id.nullable(),
  episodeId: Id.nullable(),
  season: z.number().int().nullable(),
  episode: z.number().int().nullable(),
  rating: Rating.nullable(),
  excerpt: z.string().nullable(),
  targetId: Id.nullable(),
  createdAt: IsoDateTime,
});
export type Activity = z.infer<typeof Activity>;

export const UserStats = z.object({
  episodes: z.number().int(),
  shows: z.number().int(),
  minutes: z.number().int(),
  reviews: z.number().int(),
  /** index 0 = rating 1 … index 9 = rating 10 */
  ratings: z.array(z.number().int()).length(10),
  topShows: z.array(z.object({ showId: Id, episodes: z.number().int() })),
});

export const ReviewScope = z.object({
  showId: Id,
  season: z.coerce.number().int().min(0).optional(),
  episode: z.coerce.number().int().min(0).optional(),
});

export const journalRoutes = {
  log: defineRoute({
    method: 'POST',
    path: '/logs',
    summary: 'Log an episode you watched, with an optional rating and review',
    auth: 'user',
    status: 201,
    body: LogBody,
    response: z.object({ log: LogEntry, progress: Progress }),
  }),
  deleteLog: defineRoute({
    method: 'DELETE',
    path: '/logs/:id',
    summary: 'Delete one of your logs',
    auth: 'user',
    params: z.object({ id: Id }),
    response: Ok,
  }),
  myLogs: defineRoute({
    method: 'GET',
    path: '/logs/me',
    summary: 'Your logs for an episode',
    auth: 'user',
    query: z.object({ episodeId: Id }),
    response: z.object({ items: z.array(LogEntry) }),
  }),
  diary: defineRoute({
    method: 'GET',
    path: '/users/:userId/diary',
    summary: "A user's diary, newest first",
    auth: 'optional',
    params: z.object({ userId: Id }),
    query: PageQuery.extend({ month: z.string().regex(/^\d{4}-\d{2}$/).optional() }),
    response: page(LogEntry),
  }),
  stats: defineRoute({
    method: 'GET',
    path: '/users/:userId/stats',
    summary: "A user's watching stats",
    auth: 'optional',
    params: z.object({ userId: Id }),
    response: UserStats,
  }),
  reviews: defineRoute({
    method: 'GET',
    path: '/reviews',
    summary: 'Reviews for a show, season or episode, best first',
    auth: 'optional',
    query: ReviewScope.extend(PageQuery.shape),
    response: page(LogEntry),
  }),
  progress: defineRoute({
    method: 'GET',
    path: '/progress/me',
    summary: 'Where you are in each show',
    auth: 'user',
    query: z.object({ showIds: IdList.optional() }),
    response: z.object({ items: z.array(Progress) }),
  }),
  setProgress: defineRoute({
    method: 'PUT',
    path: '/progress/me/:showId',
    summary: 'Set where you are in a show, for example "I\'m caught up"',
    auth: 'user',
    params: z.object({ showId: Id }),
    body: Position,
    response: Progress,
  }),
  feed: defineRoute({
    method: 'GET',
    path: '/feed',
    summary: 'Activity from people you follow',
    auth: 'user',
    query: PageQuery,
    response: page(Activity),
  }),
  userActivity: defineRoute({
    method: 'GET',
    path: '/users/:userId/activity',
    summary: "A user's recent activity",
    auth: 'optional',
    params: z.object({ userId: Id }),
    query: PageQuery,
    response: page(Activity),
  }),
  logsByIds: defineRoute({
    method: 'GET',
    path: '/internal/logs',
    summary: 'Logs by id, used to open AI overview citations',
    auth: 'internal',
    query: z.object({ ids: IdList }),
    response: z.object({ items: z.array(LogEntry) }),
  }),
  internalReviews: defineRoute({
    method: 'GET',
    path: '/internal/reviews',
    summary: 'Reviews for the AI overview, ranked',
    auth: 'internal',
    query: ReviewScope.extend({
      limit: z.coerce.number().int().min(1).max(500).default(100),
      /** Only reviews of episodes in this season or earlier (spoiler scope for show overviews). */
      throughSeason: z.coerce.number().int().min(0).optional(),
    }),
    response: z.object({ items: z.array(LogEntry), total: z.number().int() }),
  }),
} as const;
