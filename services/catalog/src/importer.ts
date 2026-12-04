import type { EventPublisher } from '@episodic/events';
import { counter, uuidv7 } from '@episodic/service-kit';
import { inArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { invalidateShow, type Caches } from './caches.ts';
import type * as schema from './db/schema.ts';
import { episodes, shows, type ShowRow } from './db/schema.ts';
import { slugify } from './domain.ts';
import type { CatalogProvider } from './provider.ts';

export interface ImportDeps {
  db: NodePgDatabase<typeof schema>;
  provider: CatalogProvider;
  events: EventPublisher;
  caches: Caches;
}

export interface ImportResult {
  show: ShowRow;
  created: boolean;
  episodeCount: number;
}

const imports = counter({
  name: 'catalog_imports_total',
  help: 'Show imports from the catalog source, by kind (created, refreshed) and trigger (user, sync, seed)',
  labelNames: ['kind', 'trigger'] as const,
});

type Db = ImportDeps['db'];
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const inflight = new Map<number, Promise<ImportResult | null>>();

/** First free slug among: name, name-year, name-tvmazeId. */
async function chooseSlug(
  db: Db | Tx,
  name: string,
  premiered: string | null,
  tvmazeId: number,
): Promise<string> {
  const base = slugify(name);
  const candidates = [base, ...(premiered ? [`${base}-${premiered.slice(0, 4)}`] : []), `${base}-${tvmazeId}`];
  const taken = await db
    .select({ slug: shows.slug, tvmazeId: shows.tvmazeId })
    .from(shows)
    .where(inArray(shows.slug, candidates));
  for (const candidate of candidates) {
    const owner = taken.find((t) => t.slug === candidate);
    if (!owner || owner.tvmazeId === tvmazeId) return candidate;
  }
  return `${base}-${tvmazeId}`;
}

/**
 * Import or refresh a show and all its episodes. Safe to run concurrently: the same show
 * is fetched once per process, and rows are upserted by TVmaze id. Returns null when the
 * source has no such show.
 */
export function importShow(
  deps: ImportDeps,
  tvmazeId: number,
  trigger: 'user' | 'sync' | 'seed',
): Promise<ImportResult | null> {
  const running = inflight.get(tvmazeId);
  if (running) return running;
  const job = runImport(deps, tvmazeId, trigger).finally(() => inflight.delete(tvmazeId));
  inflight.set(tvmazeId, job);
  return job;
}

async function runImport(
  { db, provider, events, caches }: ImportDeps,
  tvmazeId: number,
  trigger: 'user' | 'sync' | 'seed',
): Promise<ImportResult | null> {
  const source = await provider.fetchShow(tvmazeId);
  if (!source) return null;

  const fields = {
    name: source.name,
    network: source.network,
    premiered: source.premiered,
    status: source.status,
    genres: source.genres,
    summary: source.summary,
    posterUrl: source.posterUrl,
    backdropUrl: source.backdropUrl,
    runtime: source.runtime,
    officialSite: source.officialSite,
    weight: source.weight,
    syncedAt: new Date(),
  };

  const { show, created, eps } = await db.transaction(async (tx) => {
    const slug = await chooseSlug(tx, source.name, source.premiered, tvmazeId);
    const [row] = await tx
      .insert(shows)
      .values({ id: uuidv7(), tvmazeId, slug, ...fields })
      .onConflictDoUpdate({ target: shows.tvmazeId, set: fields })
      .returning({ id: shows.id, created: sql<boolean>`(xmax = 0)` });
    const showId = row!.id;

    const eps: { id: string; season: number; number: number }[] = [];
    for (let i = 0; i < source.episodes.length; i += 300) {
      const chunk = source.episodes.slice(i, i + 300);
      const rows = await tx
        .insert(episodes)
        .values(
          chunk.map((e) => ({
            id: uuidv7(),
            showId,
            tvmazeId: e.tvmazeId,
            season: e.season,
            number: e.number,
            name: e.name,
            airdate: e.airdate,
            airstamp: e.airstamp ? new Date(e.airstamp) : null,
            runtime: e.runtime,
            summary: e.summary,
            stillUrl: e.stillUrl,
          })),
        )
        .onConflictDoUpdate({
          target: episodes.tvmazeId,
          set: {
            season: sql`excluded.season`,
            number: sql`excluded.number`,
            name: sql`excluded.name`,
            airdate: sql`excluded.airdate`,
            airstamp: sql`excluded.airstamp`,
            runtime: sql`excluded.runtime`,
            summary: sql`excluded.summary`,
            stillUrl: sql`excluded.still_url`,
          },
        })
        .returning({ id: episodes.id, season: episodes.season, number: episodes.number });
      eps.push(...rows);
    }
    const [show] = await tx.select().from(shows).where(sql`${shows.id} = ${showId}`);
    return { show: show!, created: Boolean(row!.created), eps };
  });

  imports.inc({ kind: created ? 'created' : 'refreshed', trigger });
  await invalidateShow(caches, show, eps);
  await events.publish('show.imported', { showId: show.id, slug: show.slug, created, episodes: eps });
  return { show, created, episodeCount: eps.length };
}
