import { ReadThroughCache, type Redis } from '@episodic/service-kit';

/** Every cache the catalog uses, with the key builders shared by readers and invalidators. */
export function createCaches(redis: Redis, enabled: boolean) {
  const make = (name: string, ttlSeconds: number) => new ReadThroughCache(redis, { name, ttlSeconds, enabled });
  return {
    slug: make('catalog-slug', 3600),
    show: make('catalog-show', 300),
    episodes: make('catalog-episodes', 300),
    episode: make('catalog-episode', 300),
    list: make('catalog-list', 60),
    recent: make('catalog-recent', 60),
    remoteSearch: make('catalog-remote-search', 3600),
  };
}
export type Caches = ReturnType<typeof createCaches>;

export const cacheKey = {
  episodes: (showId: string, season?: number) => `${showId}:${season ?? 'all'}`,
  episode: (showId: string, season: number, number: number) => `${showId}:${season}:${number}`,
};

/** Drop what a rating change on one episode makes stale. */
export async function invalidateEpisode(caches: Caches, showId: string, season: number, number: number): Promise<void> {
  await Promise.all([
    caches.show.invalidate(showId),
    caches.episode.invalidate(cacheKey.episode(showId, season, number)),
    caches.episodes.invalidate(cacheKey.episodes(showId), cacheKey.episodes(showId, season)),
  ]);
}

/** Drop everything cached about a show after it is imported or refreshed. */
export async function invalidateShow(
  caches: Caches,
  show: { id: string; slug: string },
  eps: { season: number; number: number }[],
): Promise<void> {
  const seasons = [...new Set(eps.map((e) => e.season))];
  const episodeKeys = eps.map((e) => cacheKey.episode(show.id, e.season, e.number));
  const chunks: string[][] = [];
  for (let i = 0; i < episodeKeys.length; i += 500) chunks.push(episodeKeys.slice(i, i + 500));
  await Promise.all([
    caches.slug.invalidate(show.slug),
    caches.show.invalidate(show.id),
    caches.episodes.invalidate(cacheKey.episodes(show.id), ...seasons.map((s) => cacheKey.episodes(show.id, s))),
    ...chunks.map((keys) => caches.episode.invalidate(...keys)),
  ]);
}
