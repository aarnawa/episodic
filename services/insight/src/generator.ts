import { episodeCode, liveChannel, type InternalPost, type LogEntry } from '@episodic/contracts';
import type { EventPublisher } from '@episodic/events';
import { uuidv7, type Logger } from '@episodic/service-kit';
import { and, desc, eq, lte, sql } from 'drizzle-orm';
import { type DailyBudget, estimateCost } from './budget.ts';
import { overviews, scopes, type ScopeRow } from './db/schema.ts';
import { selectPosts, withRefs, type OverviewInput } from './inputs.ts';
import { aiCitationValidity, aiCost, aiDuration, aiRequests, aiTokens } from './metrics.ts';
import { renderInput } from './providers/claude.ts';
import {
  ProviderOutputError,
  ProviderRefusal,
  resolveCitations,
  type OverviewProvider,
  type ProviderResult,
  type Usage,
} from './providers/types.ts';
import type { Db, Thresholds } from './scopes.ts';

/** Where the generator reads its material from: discussion, journal and catalog in production. */
export interface Sources {
  posts(q: {
    showId: string;
    season?: number;
    episode?: number;
    throughSeason?: number;
    limit: number;
  }): Promise<{ items: InternalPost[]; total: number }>;
  reviews(q: {
    showId: string;
    season?: number;
    episode?: number;
    throughSeason?: number;
    limit: number;
  }): Promise<{ items: LogEntry[]; total: number }>;
  /** "Doc, S01E09 “When It Rains...”" — best effort; falls back to codes. */
  label(row: ScopeRow): Promise<string>;
}

export interface GeneratorDeps {
  db: Db;
  events: EventPublisher;
  logger: Logger;
  sources: Sources;
  preview: OverviewProvider;
  /** Absent when no API key is configured. */
  claude: OverviewProvider | null;
  budget: DailyBudget;
  thresholds: Thresholds;
  maxInputPosts: number;
  maxInputReviews: number;
  minCitationValidity: number;
}

export type GenerateOutcome = 'written' | 'insufficient' | 'rejected' | 'missing';

const FALLBACK_LABEL = (row: ScopeRow) =>
  row.scope === 'episode'
    ? episodeCode(row.season ?? 0, row.episode ?? 0)
    : row.scope === 'season'
      ? `Season ${row.season}`
      : `Seasons 1–${row.throughSeason}`;

function record(provider: string, outcome: string, usage?: Usage, cost?: number) {
  aiRequests.inc({ provider, outcome });
  if (usage) {
    aiTokens.inc({ direction: 'input' }, usage.input);
    aiTokens.inc({ direction: 'output' }, usage.output);
    aiTokens.inc({ direction: 'cache_read' }, usage.cacheRead);
    aiTokens.inc({ direction: 'cache_write' }, usage.cacheWrite);
  }
  if (cost) aiCost.inc(cost);
}

/** Write (or rewrite) the overview for one scope. */
export async function generateOverview(deps: GeneratorDeps, key: string, force = false): Promise<GenerateOutcome> {
  const { db, sources, logger, budget } = deps;
  const [row] = await db.select().from(scopes).where(eq(scopes.key, key));
  if (!row) return 'missing';
  const countedAtStart = row.newInputs;

  const query =
    row.scope === 'episode'
      ? { showId: row.showId, season: row.season!, episode: row.episode! }
      : row.scope === 'season'
        ? { showId: row.showId, season: row.season! }
        : { showId: row.showId, throughSeason: row.throughSeason! };
  const [posts, reviews] = await Promise.all([
    sources.posts({ ...query, limit: Math.max(deps.maxInputPosts * 2, 200) }),
    sources.reviews({ ...query, limit: deps.maxInputReviews }),
  ]);
  const available = posts.items.length + reviews.items.length;
  if (available < deps.thresholds.minInputs && !force) {
    await db
      .update(scopes)
      .set({ queuedAt: null, totalInputs: posts.total + reviews.total })
      .where(eq(scopes.key, key));
    return 'insufficient';
  }

  const picked = selectPosts(posts.items, deps.maxInputPosts);
  const refs = withRefs(picked, reviews.items);
  const episodeSummaries =
    row.scope === 'episode'
      ? []
      : (
          await db.execute<{ season: number; episode: number; content: { headline: string; consensus: string } }>(sql`
            select distinct on (${overviews.key}) ${overviews.season} as season, ${overviews.episode} as episode, ${overviews.content} as content
            from ${overviews}
            where ${and(
              eq(overviews.showId, row.showId),
              eq(overviews.scope, 'episode'),
              row.scope === 'season' ? eq(overviews.season, row.season!) : lte(overviews.season, row.throughSeason!),
            )}
            order by ${overviews.key}, ${overviews.version} desc`)
        ).rows
          .sort((a, b) => a.season - b.season || a.episode - b.episode)
          .slice(0, 40)
          .map((r) => ({ code: episodeCode(r.season, r.episode), headline: r.content.headline, consensus: r.content.consensus }));

  const input: OverviewInput = {
    scope: row.scope,
    label: await sources.label(row).catch(() => FALLBACK_LABEL(row)),
    posts: refs.posts,
    reviews: refs.reviews,
    episodeSummaries,
    totalPosts: posts.total,
  };

  const [existing] = await db
    .select({ version: overviews.version, provider: overviews.provider })
    .from(overviews)
    .where(eq(overviews.key, key))
    .orderBy(desc(overviews.version))
    .limit(1);

  // Choose who writes it: Claude when configured and today's budget allows, otherwise the Preview.
  let provider: OverviewProvider = deps.preview;
  if (deps.claude) {
    if (await budget.allows(estimateCost(renderInput(input).length))) provider = deps.claude;
    else {
      record('claude', 'budget_skipped');
      // Keep a real overview rather than replacing it with a Preview.
      if (existing?.provider === 'claude') {
        await db.update(scopes).set({ queuedAt: null }).where(eq(scopes.key, key));
        logger.warn({ key }, 'AI budget spent for today; keeping the current overview');
        return 'rejected';
      }
    }
  }

  let result: ProviderResult | null = null;
  let resolved: ReturnType<typeof resolveCitations> | null = null;
  for (let attempt = 1; attempt <= (provider.name === 'claude' ? 2 : 1); attempt++) {
    const end = aiDuration.startTimer({ provider: provider.name });
    try {
      result = await provider.generate(input);
    } catch (err) {
      end();
      const extra = err as { usage?: Usage; costUsd?: number };
      await budget.record(extra.costUsd ?? 0);
      const outcome = err instanceof ProviderRefusal ? 'refusal' : err instanceof ProviderOutputError ? 'schema_error' : 'error';
      record(provider.name, outcome, extra.usage, extra.costUsd);
      if (outcome === 'error') throw err; // network/API errors: let the job retry with backoff
      logger.warn({ key, outcome, err: String(err) }, 'overview not written');
      await db.update(scopes).set({ queuedAt: null }).where(eq(scopes.key, key));
      return 'rejected';
    }
    end();
    await budget.record(result.costUsd);
    resolved = resolveCitations(result.draft, input);
    aiCitationValidity.observe({ provider: provider.name }, resolved.validity);
    if (resolved.validity >= deps.minCitationValidity) {
      record(provider.name, result.outcome, result.usage, result.costUsd);
      break;
    }
    record(provider.name, 'invalid_citations', result.usage, result.costUsd);
    logger.warn({ key, attempt, validity: resolved.validity }, 'overview citations failed validation');
    resolved = null;
  }
  if (!result || !resolved) {
    await db.update(scopes).set({ queuedAt: null }).where(eq(scopes.key, key));
    return 'rejected';
  }

  // How far the overview reaches: the latest episode among its inputs.
  const maxEpisodeIn = (season: number) =>
    Math.max(
      0,
      ...input.posts.filter((p) => p.season === season).map((p) => p.episode ?? 0),
      ...input.reviews.filter((r) => r.season === season).map((r) => r.episode),
    );
  const throughSeason = row.scope === 'show' ? row.throughSeason! : row.season!;
  const throughEpisode = row.scope === 'episode' ? row.episode! : maxEpisodeIn(throughSeason);

  const id = uuidv7();
  const version = (existing?.version ?? 0) + 1;
  await db.transaction(async (tx) => {
    await tx.insert(overviews).values({
      id,
      key,
      scope: row.scope,
      showId: row.showId,
      season: row.scope === 'show' ? null : row.season,
      episode: row.scope === 'episode' ? row.episode : null,
      throughSeason,
      throughEpisode,
      version,
      content: resolved.content,
      provider: result.provider,
      model: result.model,
      inputPosts: input.posts.length,
      totalPosts: posts.total,
      inputReviews: input.reviews.length,
      citationValidity: resolved.validity,
      inputTokens: result.usage.input,
      outputTokens: result.usage.output,
      cacheReadTokens: result.usage.cacheRead,
      cacheWriteTokens: result.usage.cacheWrite,
      costUsd: result.costUsd,
      generatedAt: new Date(),
    });
    await tx
      .update(scopes)
      .set({
        newInputs: sql`greatest(${scopes.newInputs} - ${countedAtStart}, 0)`,
        lastInputCount: input.posts.length + input.reviews.length,
        totalInputs: posts.total + reviews.total,
        lastGeneratedAt: new Date(),
        queuedAt: null,
      })
      .where(eq(scopes.key, key));
  });

  const envelope = await deps.events.publish('overview.updated', {
    overviewId: id,
    scope: row.scope,
    showId: row.showId,
    season: row.scope === 'show' ? row.throughSeason : row.season,
    episode: row.scope === 'episode' ? row.episode : null,
    version,
  });
  await deps.events.live(liveChannel.overview(row.showId), {
    kind: 'overview.updated',
    showId: row.showId,
    scope: row.scope,
    season: row.scope === 'show' ? row.throughSeason : row.season,
    episode: row.scope === 'episode' ? row.episode : null,
    occurredAt: envelope.occurredAt,
  });
  logger.info(
    { key, version, provider: result.provider, model: result.model, posts: input.posts.length, costUsd: result.costUsd },
    'overview written',
  );
  return 'written';
}
