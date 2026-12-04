import type { EpisodeSummary, Episode, ShowSummary } from '@episodic/contracts';
import { toIso } from '@episodic/service-kit';
import type { EpisodeRow, ShowRow } from './db/schema.ts';

export const average = (sum: number, count: number): number | null =>
  count > 0 ? Math.round((sum / count) * 100) / 100 : null;

export const toShowSummary = (s: ShowRow): ShowSummary => ({
  id: s.id,
  slug: s.slug,
  name: s.name,
  network: s.network,
  premiered: s.premiered,
  status: s.status,
  genres: s.genres,
  posterUrl: s.posterUrl,
  rating: { average: average(s.ratingSum, s.ratingCount), count: s.ratingCount },
});

const aired = (airstamp: Date | null, now = Date.now()) => airstamp !== null && airstamp.getTime() <= now;

export const toEpisodeSummary = (e: EpisodeRow): EpisodeSummary => ({
  id: e.id,
  showId: e.showId,
  season: e.season,
  number: e.number,
  name: e.name,
  airdate: e.airdate,
  airstamp: toIso(e.airstamp),
  runtime: e.runtime,
  aired: aired(e.airstamp),
  rating: { average: average(e.ratingSum, e.ratingCount), count: e.ratingCount },
});

export const toEpisode = (e: EpisodeRow): Episode => ({
  ...toEpisodeSummary(e),
  summary: e.summary,
  stillUrl: e.stillUrl,
  histogram: Array.from({ length: 10 }, (_, i) => Math.max(0, e.histogram[i] ?? 0)),
});

/** "Doctor Who (2005)" → "doctor-who-2005"; accents folded, at most 80 characters. */
export function slugify(name: string): string {
  return (
    name
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80)
      .replace(/-+$/g, '') || 'show'
  );
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
