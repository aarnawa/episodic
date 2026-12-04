import { z } from 'zod';
import { Id, IsoDateTime, Ok, Position } from './common.ts';
import { defineRoute } from './route.ts';

export const Support = z.enum(['most', 'many', 'some', 'few']);
export const SentimentLabel = z.enum(['loved', 'liked', 'mixed', 'disliked', 'hated']);

export const Citation = z.object({ postId: Id, kind: z.enum(['post', 'review']) });

export const OverviewPoint = z.object({
  point: z.string(),
  support: Support,
  citations: z.array(Citation),
});

/** What an AI overview says. Every point cites the posts or reviews it rests on. */
export const OverviewContent = z.object({
  headline: z.string(),
  consensus: z.string(),
  sentiment: z.object({ score: z.number().min(-1).max(1), label: SentimentLabel }),
  praised: z.array(OverviewPoint),
  criticised: z.array(OverviewPoint),
  debated: z.array(
    z.object({ topic: z.string(), sides: z.array(z.string()), citations: z.array(Citation) }),
  ),
  standoutMoments: z.array(z.object({ moment: z.string(), citations: z.array(Citation) })),
  confidence: z.enum(['low', 'medium', 'high']),
});
export type OverviewContent = z.infer<typeof OverviewContent>;

export const OverviewScope = z.enum(['episode', 'season', 'show']);
export type OverviewScope = z.infer<typeof OverviewScope>;

export const Overview = z.object({
  id: Id,
  scope: OverviewScope,
  showId: Id,
  season: z.number().int().nullable(),
  episode: z.number().int().nullable(),
  /** The furthest episode this overview may mention; readers before this point don't see it. */
  through: Position,
  version: z.number().int(),
  content: OverviewContent,
  provider: z.enum(['claude', 'preview']),
  model: z.string(),
  inputPosts: z.number().int(),
  totalPosts: z.number().int(),
  inputReviews: z.number().int(),
  citationValidity: z.number().min(0).max(1),
  generatedAt: IsoDateTime,
});
export type Overview = z.infer<typeof Overview>;

export const OverviewStatus = z.object({
  state: z.enum(['ready', 'pending', 'insufficient']),
  /** How many more posts are needed before a first overview is written. */
  postsNeeded: z.number().int(),
  regenerating: z.boolean(),
  overview: Overview.nullable(),
});
export type OverviewStatus = z.infer<typeof OverviewStatus>;

export const insightRoutes = {
  episode: defineRoute({
    method: 'GET',
    path: '/overviews/episode/:showId/:season/:episode',
    summary: "An episode's AI overview",
    auth: 'none',
    params: z.object({
      showId: Id,
      season: z.coerce.number().int().min(0),
      episode: z.coerce.number().int().min(0),
    }),
    response: OverviewStatus,
  }),
  season: defineRoute({
    method: 'GET',
    path: '/overviews/season/:showId/:season',
    summary: "A season's AI overview",
    auth: 'none',
    params: z.object({ showId: Id, season: z.coerce.number().int().min(0) }),
    response: OverviewStatus,
  }),
  show: defineRoute({
    method: 'GET',
    path: '/overviews/show/:showId',
    summary: 'The show-level AI overview, cumulative through a season so it never spoils later ones',
    auth: 'none',
    params: z.object({ showId: Id }),
    query: z.object({ throughSeason: z.coerce.number().int().min(1).optional() }),
    response: OverviewStatus,
  }),
  refresh: defineRoute({
    method: 'POST',
    path: '/overviews/:id/refresh',
    summary: 'Queue an overview to be written again (admins)',
    auth: 'admin',
    params: z.object({ id: Id }),
    response: Ok,
  }),
} as const;
