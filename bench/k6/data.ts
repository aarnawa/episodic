// The dataset bench/src/dataset.ts made, and the page views that use it.
import { SharedArray } from 'k6/data';
import { read } from './lib.ts';

export interface Target {
  slug: string;
  showId: string;
  season: number;
  number: number;
  episodeId: string;
  threadId: string;
}
export interface Dataset {
  users: { handle: string; cookie: string }[];
  episodes: Target[];
  shows: { slug: string; name: string }[];
}

// One copy in memory, shared by every virtual user. Written by bench/src/dataset.ts.
const load = <K extends keyof Dataset>(key: K) =>
  new SharedArray(key, () => (JSON.parse(open(__ENV.DATASET || '/data/dataset.json')) as Dataset)[key] as unknown[]) as unknown as Dataset[K];
export const users = load('users');
export const episodes = load('episodes');
export const shows = load('shows');

export const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;

/**
 * Real traffic crowds onto a few episodes: half of it goes to the busiest fifth. A uniform
 * choice would flatter a system with no cache and punish one that has it.
 */
export const pickHot = <T>(list: readonly T[]): T =>
  Math.random() < 0.5 ? list[Math.floor(Math.random() * Math.max(1, list.length / 5))]! : pick(list);

/** 70% of page views are signed in. */
export const maybeSignedIn = (): Record<string, string> => (Math.random() < 0.7 ? { cookie: pick(users).cookie } : {});

export function episodeView(target: Target, headers: Record<string, string>): void {
  read('episode page', `/v1/pages/episode/${target.slug}/${target.season}/${target.number}`, headers);
  read('thread posts', `/v1/threads/${target.threadId}/posts?sort=top`, headers);
}

/** One page view, in roughly the proportions people browse. */
export function pageView(): void {
  const headers = maybeSignedIn();
  const roll = Math.random();
  if (roll < 0.45) episodeView(pickHot(episodes), headers);
  else if (roll < 0.65) read('home page', '/v1/pages/home', headers);
  else if (roll < 0.85) read('show page', `/v1/pages/show/${pickHot(shows).slug}`, headers);
  else if (roll < 0.95) read('profile page', `/v1/pages/user/${pick(users).handle}`, headers);
  else read('search', `/v1/search?q=${encodeURIComponent(pick(shows).name.slice(0, 5))}`, headers);
}
