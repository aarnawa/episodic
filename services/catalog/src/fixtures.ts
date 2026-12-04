import type { RemoteShow } from '@episodic/contracts';
import type { CatalogProvider, ProviderShow } from './provider.ts';

const DAY = 86_400_000;
const at = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString();

/**
 * A made-up show whose episodes air weekly, starting `firstAirOffset` days from today
 * (negative = in the past). `seasons` lists the episode count of each season.
 */
export function fixtureShow(
  tvmazeId: number,
  name: string,
  premiered: string,
  seasons: number[],
  firstAirOffset = -30,
): ProviderShow {
  let offset = firstAirOffset;
  return {
    tvmazeId,
    name,
    network: 'Fox',
    premiered,
    status: 'Running',
    genres: ['Drama'],
    summary: `${name} is a show.`,
    posterUrl: `https://static.tvmaze.com/${tvmazeId}.jpg`,
    backdropUrl: null,
    runtime: 60,
    officialSite: null,
    weight: 90,
    episodes: seasons.flatMap((count, si) =>
      Array.from({ length: count }, (_, ei) => {
        offset += 7;
        return {
          tvmazeId: tvmazeId * 1000 + si * 100 + ei + 1,
          season: si + 1,
          number: ei + 1,
          name: `${name} ${si + 1}x${ei + 1}`,
          airdate: at(offset).slice(0, 10),
          airstamp: at(offset),
          runtime: 60,
          summary: null,
          stillUrl: null,
        };
      }),
    ),
  };
}

/** An in-memory catalog source for tests and offline runs (no network). */
export class FixtureProvider implements CatalogProvider {
  readonly shows = new Map<number, ProviderShow>();
  searches = 0;
  failSearch = false;
  slowSearchMs = 0;

  constructor(shows: ProviderShow[] = []) {
    for (const s of shows) this.add(s);
  }

  add(show: ProviderShow): void {
    this.shows.set(show.tvmazeId, show);
  }

  async search(q: string): Promise<RemoteShow[]> {
    this.searches++;
    if (this.failSearch) throw new Error('catalog source unavailable');
    if (this.slowSearchMs) await new Promise((resolve) => setTimeout(resolve, this.slowSearchMs));
    return [...this.shows.values()]
      .filter((s) => s.name.toLowerCase().includes(q.toLowerCase()))
      .map((s) => ({ tvmazeId: s.tvmazeId, name: s.name, premiered: s.premiered, network: s.network, posterUrl: s.posterUrl }));
  }

  async fetchShow(id: number): Promise<ProviderShow | null> {
    return this.shows.get(id) ?? null;
  }

  async updatedSince(): Promise<Map<number, number>> {
    return new Map();
  }
}
