import type { EpisodeSummary, Position } from '@episodic/contracts';

/** S3E9. Short on purpose: it is read at a glance on a card. */
export const code = (season: number, episode: number) => `S${season}E${episode}`;

export const episodeHref = (slug: string, season: number, episode: number) =>
  `/shows/${slug}/${season}/${episode}`;

/** Ratings are stored 1–10 and shown as 0.5–5 stars. */
export const stars = (rating: number) => (rating / 2).toFixed(1).replace(/\.0$/, '');
export const average = (rating: number | null) => (rating === null ? null : (rating / 2).toFixed(1));

/** Five steps for the card strip. The number is always printed too. */
export const ratingStep = (rating: number | null): 0 | 1 | 2 | 3 | 4 | 5 => {
  if (rating === null) return 0;
  const s = rating / 2;
  if (s < 2.5) return 1;
  if (s < 3.25) return 2;
  if (s < 3.75) return 3;
  if (s < 4.25) return 4;
  return 5;
};

/** The card strip's colour: red while it has just aired, then its community rating once it's face up. */
export function cardTone(ep: { airstamp: string | null; rating: { average: number | null } }, faceUp: boolean, now = Date.now()) {
  const aired = ep.airstamp ? now - Date.parse(ep.airstamp) : Infinity;
  if (aired >= 0 && aired < 72 * 3_600_000) return 'tonight' as const;
  return faceUp ? ratingStep(ep.rating.average) : 0;
}

/** Negative when `a` comes before `b`. */
export const comparePositions = (a: Position, b: Position) =>
  a.season === b.season ? a.episode - b.episode : a.season - b.season;

export type CardState = 'watched' | 'next' | 'facedown' | 'open' | 'upcoming';

/**
 * How an episode card lies on the board. With no progress recorded every aired card is open:
 * the reader hasn't told us where they are, and titles alone are on every listing.
 */
export function cardState(
  ep: Pick<EpisodeSummary, 'season' | 'number' | 'aired'>,
  progress: Position | null,
  nextUp: Position | null,
): CardState {
  if (!ep.aired) return 'upcoming';
  if (!progress) return 'open';
  const at = { season: ep.season, episode: ep.number };
  if (comparePositions(at, progress) <= 0) return 'watched';
  if (nextUp && comparePositions(at, nextUp) === 0) return 'next';
  return 'facedown';
}

/** The first aired episode after the reader's progress. Specials (season 0) don't count. */
export function nextUp(episodes: EpisodeSummary[], progress: Position | null): Position | null {
  if (!progress) return null;
  const after = episodes
    .filter((e) => e.aired && e.season > 0)
    .map((e) => ({ season: e.season, episode: e.number }))
    .filter((p) => comparePositions(p, progress) > 0)
    .sort(comparePositions);
  return after[0] ?? null;
}

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 31_536_000],
  ['month', 2_592_000],
  ['week', 604_800],
  ['day', 86_400],
  ['hour', 3600],
  ['minute', 60],
];
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

export function ago(iso: string, now = Date.now()): string {
  const seconds = Math.round((Date.parse(iso) - now) / 1000);
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return relative.format(Math.trunc(seconds / size), unit);
  }
  return 'just now';
}

/** Air dates are calendar dates, so they are shown as written, without a time zone shift. */
export function airDate(date: string | null, now = new Date()): string {
  if (!date) return 'No date yet';
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const when = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('en', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    ...(y === now.getUTCFullYear() ? {} : { year: 'numeric' }),
  }).format(when);
}

export const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

export const year = (date: string | null) => date?.slice(0, 4) ?? null;

/**
 * Only same-site paths may be used as a redirect target after signing in. Parsed the way a browser
 * parses it, because browsers drop tabs and newlines and read a backslash as a slash.
 */
export function safeNext(next: string | undefined): string {
  if (!next?.startsWith('/')) return '/';
  const base = 'http://same.site';
  const url = URL.parse(next, base);
  if (url?.origin !== base || url.pathname.startsWith('//')) return '/';
  return url.pathname + url.search + url.hash;
}
