import { z } from 'zod';
import { Id, IsoDateTime, Rating } from './common.ts';
import { ThreadScope } from './discussion.ts';
import { OverviewScope } from './insight.ts';

const EpisodePoint = { showId: Id, season: z.number().int(), episode: z.number().int() };

/** Every event the services exchange. Payloads are versioned with the envelope. */
export const eventSchemas = {
  'user.registered': z.object({ userId: Id, handle: z.string() }),
  'user.followed': z.object({ followerId: Id, followeeId: Id }),
  'user.unfollowed': z.object({ followerId: Id, followeeId: Id }),

  'show.imported': z.object({
    showId: Id,
    slug: z.string(),
    created: z.boolean(),
    episodes: z.array(z.object({ id: Id, season: z.number().int(), number: z.number().int() })),
  }),

  /** `rating` is the user's effective rating for the episode after this log, `previousRating` before it. */
  'episode.logged': z.object({
    logId: Id,
    userId: Id,
    episodeId: Id,
    ...EpisodePoint,
    rating: Rating.nullable(),
    previousRating: Rating.nullable(),
    liked: z.boolean(),
    hasReview: z.boolean(),
    reviewExcerpt: z.string().nullable(),
  }),
  /** `rating` is the user's effective rating before the delete, `newRating` after (an older log may still rate it). */
  'episode.unlogged': z.object({
    logId: Id,
    userId: Id,
    episodeId: Id,
    ...EpisodePoint,
    rating: Rating.nullable(),
    newRating: Rating.nullable(),
  }),
  'progress.updated': z.object({ userId: Id, ...EpisodePoint }),

  'thread.created': z.object({
    threadId: Id,
    showId: Id,
    scope: ThreadScope,
    season: z.number().int().nullable(),
    episode: z.number().int().nullable(),
    authorId: Id.nullable(),
    title: z.string(),
  }),
  'post.created': z.object({
    postId: Id,
    threadId: Id,
    parentId: Id.nullable(),
    showId: Id,
    scope: ThreadScope,
    season: z.number().int().nullable(),
    episode: z.number().int().nullable(),
    authorId: Id,
    excerpt: z.string(),
    threadPostCount: z.number().int(),
  }),
  'post.deleted': z.object({ postId: Id, threadId: Id, showId: Id }),
  'post.voted': z.object({ postId: Id, threadId: Id, score: z.number().int() }),

  'overview.updated': z.object({
    overviewId: Id,
    scope: OverviewScope,
    showId: Id,
    season: z.number().int().nullable(),
    episode: z.number().int().nullable(),
    version: z.number().int(),
  }),
} as const;

export type EventType = keyof typeof eventSchemas;
export type EventPayload<T extends EventType> = z.infer<(typeof eventSchemas)[T]>;

export const EventEnvelope = z.object({
  id: Id,
  type: z.string(),
  version: z.literal(1),
  occurredAt: IsoDateTime,
  producer: z.string(),
  traceparent: z.string().optional(),
  payload: z.unknown(),
});
export type EventEnvelope = z.infer<typeof EventEnvelope>;

/** Each producing service writes one stream. */
export const streamOf = (type: EventType): string => {
  const domain = type.split('.')[0];
  switch (domain) {
    case 'user':
      return 'ev:identity';
    case 'show':
      return 'ev:catalog';
    case 'episode':
    case 'progress':
      return 'ev:journal';
    case 'thread':
    case 'post':
      return 'ev:discussion';
    case 'overview':
      return 'ev:insight';
    default:
      throw new Error(`no stream for ${type}`);
  }
};

/** Pub/sub channels for live delivery to browsers (fan-out to every gateway pod). */
export const liveChannel = {
  thread: (threadId: string) => `live:thread:${threadId}`,
  overview: (showId: string) => `live:overview:${showId}`,
} as const;

export const LiveMessage = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('post.created'),
    threadId: Id,
    postId: Id,
    parentId: Id.nullable(),
    authorId: Id,
    occurredAt: IsoDateTime,
  }),
  z.object({ kind: z.literal('post.voted'), threadId: Id, postId: Id, score: z.number().int(), occurredAt: IsoDateTime }),
  z.object({
    kind: z.literal('overview.updated'),
    showId: Id,
    scope: OverviewScope,
    season: z.number().int().nullable(),
    episode: z.number().int().nullable(),
    occurredAt: IsoDateTime,
  }),
]);
export type LiveMessage = z.infer<typeof LiveMessage>;
