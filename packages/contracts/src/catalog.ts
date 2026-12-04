import { z } from 'zod';
import { Id, IdList, IsoDate, IsoDateTime, Slug } from './common.ts';
import { defineRoute } from './route.ts';

/** Community rating on the 1–10 scale. `average` is null until someone rates. */
export const RatingAgg = z.object({
  average: z.number().nullable(),
  count: z.number().int(),
});

export const EpisodeRef = z.object({
  id: Id,
  season: z.number().int(),
  number: z.number().int(),
  name: z.string(),
  airstamp: IsoDateTime.nullable(),
});

export const ShowSummary = z.object({
  id: Id,
  slug: Slug,
  name: z.string(),
  network: z.string().nullable(),
  premiered: IsoDate.nullable(),
  status: z.string(),
  genres: z.array(z.string()),
  posterUrl: z.url().nullable(),
  rating: RatingAgg,
});
export type ShowSummary = z.infer<typeof ShowSummary>;

export const SeasonSummary = z.object({
  number: z.number().int(),
  episodeCount: z.number().int(),
  airedCount: z.number().int(),
  premiered: IsoDate.nullable(),
});

export const Show = ShowSummary.extend({
  tvmazeId: z.number().int(),
  summary: z.string().nullable(),
  backdropUrl: z.url().nullable(),
  runtime: z.number().int().nullable(),
  officialSite: z.url().nullable(),
  seasons: z.array(SeasonSummary),
  latestEpisode: EpisodeRef.nullable(),
  nextEpisode: EpisodeRef.nullable(),
  sourceUrl: z.url(),
});
export type Show = z.infer<typeof Show>;

export const EpisodeSummary = z.object({
  id: Id,
  showId: Id,
  season: z.number().int(),
  number: z.number().int(),
  name: z.string(),
  airdate: IsoDate.nullable(),
  airstamp: IsoDateTime.nullable(),
  runtime: z.number().int().nullable(),
  aired: z.boolean(),
  rating: RatingAgg,
});
export type EpisodeSummary = z.infer<typeof EpisodeSummary>;

export const Episode = EpisodeSummary.extend({
  summary: z.string().nullable(),
  stillUrl: z.url().nullable(),
  /** Count of ratings at each step, index 0 = rating 1 (half a star) … index 9 = rating 10. */
  histogram: z.array(z.number().int()).length(10),
});
export type Episode = z.infer<typeof Episode>;

export const RemoteShow = z.object({
  tvmazeId: z.number().int(),
  name: z.string(),
  premiered: IsoDate.nullable(),
  network: z.string().nullable(),
  posterUrl: z.url().nullable(),
});
export type RemoteShow = z.infer<typeof RemoteShow>;

export const RecentEpisode = z.object({ episode: EpisodeSummary, show: ShowSummary });
export type RecentEpisode = z.infer<typeof RecentEpisode>;

const ShowKey = z.object({ show: z.string().min(1).max(120) });

export const catalogRoutes = {
  search: defineRoute({
    method: 'GET',
    path: '/shows/search',
    summary: 'Search stored shows; suggests TVmaze shows that are not stored yet',
    auth: 'none',
    query: z.object({
      q: z.string().trim().min(1).max(100),
      limit: z.coerce.number().int().min(1).max(25).default(10),
      remote: z.enum(['auto', 'never']).default('auto'),
    }),
    response: z.object({ items: z.array(ShowSummary), remote: z.array(RemoteShow) }),
  }),
  importShow: defineRoute({
    method: 'POST',
    path: '/shows/import',
    summary: 'Import a show and its episodes from TVmaze',
    auth: 'user',
    body: z.object({ tvmazeId: z.number().int().positive() }),
    response: z.object({ show: ShowSummary, created: z.boolean() }),
  }),
  list: defineRoute({
    method: 'GET',
    path: '/shows',
    summary: 'Browse stored shows',
    auth: 'none',
    query: z.object({
      sort: z.enum(['popular', 'rating', 'recent']).default('popular'),
      limit: z.coerce.number().int().min(1).max(60).default(24),
    }),
    response: z.object({ items: z.array(ShowSummary) }),
  }),
  get: defineRoute({
    method: 'GET',
    path: '/shows/:show',
    summary: 'A show by slug or id, with its seasons',
    auth: 'none',
    params: ShowKey,
    response: Show,
  }),
  episodes: defineRoute({
    method: 'GET',
    path: '/shows/:show/episodes',
    summary: "A show's episodes, optionally one season",
    auth: 'none',
    params: ShowKey,
    query: z.object({ season: z.coerce.number().int().min(0).optional() }),
    response: z.object({ items: z.array(EpisodeSummary) }),
  }),
  episode: defineRoute({
    method: 'GET',
    path: '/shows/:show/episodes/:season/:number',
    summary: 'One episode',
    auth: 'none',
    params: ShowKey.extend({
      season: z.coerce.number().int().min(0),
      number: z.coerce.number().int().min(0),
    }),
    response: z.object({ show: ShowSummary, episode: Episode }),
  }),
  recent: defineRoute({
    method: 'GET',
    path: '/episodes/recent',
    summary: 'Episodes that aired recently, newest first',
    auth: 'none',
    query: z.object({
      hours: z.coerce.number().int().min(1).max(24 * 14).default(72),
      limit: z.coerce.number().int().min(1).max(60).default(24),
      showIds: IdList.optional(),
    }),
    response: z.object({ items: z.array(RecentEpisode) }),
  }),
  showsByIds: defineRoute({
    method: 'GET',
    path: '/internal/shows',
    summary: 'Batch show lookup',
    auth: 'internal',
    query: z.object({ ids: IdList }),
    response: z.object({ items: z.array(ShowSummary) }),
  }),
  episodesByIds: defineRoute({
    method: 'GET',
    path: '/internal/episodes',
    summary: 'Batch episode lookup',
    auth: 'internal',
    query: z.object({ ids: IdList }),
    response: z.object({ items: z.array(EpisodeSummary) }),
  }),
} as const;
