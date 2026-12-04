import { catalogRoutes, discussionRoutes, episodeCode, journalRoutes } from '@episodic/contracts';
import type { ServiceClient } from '@episodic/service-kit';
import type { ScopeRow } from './db/schema.ts';
import type { Sources } from './generator.ts';

/** Reads overview material from the discussion, journal and catalog services. */
export function httpSources(clients: { discussion: ServiceClient; journal: ServiceClient; catalog: ServiceClient }): Sources {
  const timeoutMs = 10_000;
  return {
    posts: (query) => clients.discussion.call(discussionRoutes.internalPosts, { query }, { timeoutMs }),
    reviews: (query) => clients.journal.call(journalRoutes.internalReviews, { query }, { timeoutMs }),
    async label(row: ScopeRow) {
      const show = await clients.catalog.call(catalogRoutes.get, { params: { show: row.showId } });
      if (row.scope === 'episode') {
        const { episode } = await clients.catalog.call(catalogRoutes.episode, {
          params: { show: row.showId, season: row.season!, number: row.episode! },
        });
        return `${show.name}, ${episodeCode(episode.season, episode.number)} “${episode.name}”`;
      }
      if (row.scope === 'season') return `${show.name}, season ${row.season}`;
      return row.throughSeason === 1 ? `${show.name}, season 1` : `${show.name}, seasons 1–${row.throughSeason}`;
    },
  };
}
