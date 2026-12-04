import type { RemoteShow } from '@episodic/contracts';
import { counter, histogram, type Logger } from '@episodic/service-kit';

export interface ProviderEpisode {
  tvmazeId: number;
  season: number;
  number: number;
  name: string;
  airdate: string | null;
  airstamp: string | null;
  runtime: number | null;
  summary: string | null;
  stillUrl: string | null;
}

export interface ProviderShow {
  tvmazeId: number;
  name: string;
  network: string | null;
  premiered: string | null;
  status: string;
  genres: string[];
  summary: string | null;
  posterUrl: string | null;
  backdropUrl: string | null;
  runtime: number | null;
  officialSite: string | null;
  weight: number;
  episodes: ProviderEpisode[];
}

/** Where shows come from. TVmaze today; another source only needs these three calls. */
export interface CatalogProvider {
  search(q: string): Promise<RemoteShow[]>;
  /** Null when the source has no such show. */
  fetchShow(tvmazeId: number): Promise<ProviderShow | null>;
  /** Shows changed in the period, as id → last-updated unix seconds. */
  updatedSince(period: 'day' | 'week'): Promise<Map<number, number>>;
}

const providerRequests = counter({
  name: 'catalog_provider_requests_total',
  help: 'Calls to the catalog source (TVmaze), by endpoint and outcome (ok, not_found, rate_limited, error)',
  labelNames: ['endpoint', 'outcome'] as const,
});
const providerDuration = histogram({
  name: 'catalog_provider_request_duration_seconds',
  help: 'Catalog source (TVmaze) response time, by endpoint',
  labelNames: ['endpoint'] as const,
});

// ---- TVmaze response shapes (only the fields we read) ----
interface TvmImage {
  medium?: string | null;
  original?: string | null;
}
interface TvmShow {
  id: number;
  name: string;
  status?: string | null;
  genres?: string[];
  runtime?: number | null;
  averageRuntime?: number | null;
  premiered?: string | null;
  officialSite?: string | null;
  weight?: number | null;
  network?: { name?: string | null } | null;
  webChannel?: { name?: string | null } | null;
  image?: TvmImage | null;
  summary?: string | null;
  _embedded?: { episodes?: TvmEpisode[] };
}
interface TvmEpisode {
  id: number;
  name?: string | null;
  season: number;
  number: number | null;
  airdate?: string | null;
  airstamp?: string | null;
  runtime?: number | null;
  image?: TvmImage | null;
  summary?: string | null;
}
interface TvmShowImage {
  type?: string | null;
  main?: boolean;
  resolutions?: { original?: { url?: string } };
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };

/** TVmaze summaries are HTML; we store plain paragraphs separated by blank lines. */
export function htmlToText(html: string | null | undefined): string | null {
  if (!html) return null;
  const text = html
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, code: string) => {
      if (code.startsWith('#x')) return String.fromCodePoint(parseInt(code.slice(2), 16));
      if (code.startsWith('#') && code !== '#39') return String.fromCodePoint(Number(code.slice(1)));
      return ENTITIES[code.toLowerCase()] ?? m;
    })
    .replace(/[ \t]+/g, ' ')
    .trim();
  return text || null;
}

const httpsUrl = (value: string | null | undefined): string | null => {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
};

const dateOrNull = (v: string | null | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * TVmaze client. TVmaze allows about 20 calls per 10 seconds per IP, so calls are spaced
 * at least `minIntervalMs` apart within a process and 429s back off and retry.
 */
export class TvmazeProvider implements CatalogProvider {
  readonly #base: string;
  readonly #logger: Logger | undefined;
  readonly #minIntervalMs: number;
  #nextSlot = 0;

  constructor(opts: { baseUrl: string; logger?: Logger; minIntervalMs?: number }) {
    this.#base = opts.baseUrl.replace(/\/$/, '');
    this.#logger = opts.logger;
    this.#minIntervalMs = opts.minIntervalMs ?? 550;
  }

  /** `maxWaitMs`: give up at once, without taking a place, if the line is already longer than this. */
  async #get<T>(endpoint: string, path: string, timeoutMs = 8000, maxWaitMs = Infinity): Promise<T | null> {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const now = Date.now();
      const slot = Math.max(now, this.#nextSlot);
      if (slot - now > maxWaitMs) throw new Error(`too many TVmaze calls are waiting for another ${endpoint}`);
      this.#nextSlot = slot + this.#minIntervalMs;
      if (slot > now) await sleep(slot - now);

      const end = providerDuration.startTimer({ endpoint });
      let res: Response;
      try {
        res = await fetch(`${this.#base}${path}`, {
          headers: { accept: 'application/json', 'user-agent': 'episodic/0.1 (TV episode diary)' },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        end();
        providerRequests.inc({ endpoint, outcome: 'error' });
        if (attempt === 3) throw err;
        await sleep(500 * attempt);
        continue;
      }
      end();
      if (res.status === 404) {
        providerRequests.inc({ endpoint, outcome: 'not_found' });
        return null;
      }
      if (res.status === 429) {
        providerRequests.inc({ endpoint, outcome: 'rate_limited' });
        this.#logger?.warn({ endpoint, attempt }, 'TVmaze rate limit hit; backing off');
        await sleep(2000 * attempt);
        continue;
      }
      if (!res.ok) {
        providerRequests.inc({ endpoint, outcome: 'error' });
        throw new Error(`TVmaze ${endpoint} returned ${res.status}`);
      }
      providerRequests.inc({ endpoint, outcome: 'ok' });
      return (await res.json()) as T;
    }
    throw new Error(`TVmaze ${endpoint} kept rate-limiting`);
  }

  async search(q: string): Promise<RemoteShow[]> {
    const hits = await this.#get<{ show: TvmShow }[]>('search', `/search/shows?q=${encodeURIComponent(q)}`, 2500, 1500);
    return (hits ?? []).map(({ show }) => ({
      tvmazeId: show.id,
      name: show.name,
      premiered: dateOrNull(show.premiered),
      network: show.network?.name ?? show.webChannel?.name ?? null,
      posterUrl: httpsUrl(show.image?.medium ?? show.image?.original),
    }));
  }

  async fetchShow(tvmazeId: number): Promise<ProviderShow | null> {
    const show = await this.#get<TvmShow>('show', `/shows/${tvmazeId}?embed=episodes`);
    if (!show) return null;
    const images = await this.#get<TvmShowImage[]>('images', `/shows/${tvmazeId}/images`).catch(() => null);
    const backgrounds = (images ?? []).filter((i) => i.type === 'background');
    const backdrop = backgrounds.find((i) => i.main) ?? backgrounds[0];

    return {
      tvmazeId: show.id,
      name: show.name,
      network: show.network?.name ?? show.webChannel?.name ?? null,
      premiered: dateOrNull(show.premiered),
      status: show.status ?? 'Unknown',
      genres: show.genres ?? [],
      summary: htmlToText(show.summary),
      posterUrl: httpsUrl(show.image?.original ?? show.image?.medium),
      backdropUrl: httpsUrl(backdrop?.resolutions?.original?.url),
      runtime: show.runtime ?? show.averageRuntime ?? null,
      officialSite: httpsUrl(show.officialSite),
      weight: show.weight ?? 0,
      episodes: (show._embedded?.episodes ?? [])
        .filter((e): e is TvmEpisode & { number: number } => typeof e.number === 'number' && e.season > 0)
        .map((e) => ({
          tvmazeId: e.id,
          season: e.season,
          number: e.number,
          name: e.name?.trim() || `Episode ${e.number}`,
          airdate: dateOrNull(e.airdate),
          airstamp: e.airstamp ? new Date(e.airstamp).toISOString() : null,
          runtime: e.runtime ?? null,
          summary: htmlToText(e.summary),
          stillUrl: httpsUrl(e.image?.original ?? e.image?.medium),
        })),
    };
  }

  async updatedSince(period: 'day' | 'week'): Promise<Map<number, number>> {
    const updates = await this.#get<Record<string, number>>('updates', `/updates/shows?since=${period}`);
    return new Map(Object.entries(updates ?? {}).map(([id, ts]) => [Number(id), ts]));
  }
}
