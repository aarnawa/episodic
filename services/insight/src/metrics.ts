import { counter, gauge, histogram } from '@episodic/service-kit';

export const aiRequests = counter({
  name: 'ai_requests_total',
  help: 'Overview generations, by provider and outcome (success, fallback, refusal, schema_error, invalid_citations, budget_skipped, error)',
  labelNames: ['provider', 'outcome'] as const,
});

export const aiDuration = histogram({
  name: 'ai_generation_duration_seconds',
  help: 'Time to write one overview, by provider',
  labelNames: ['provider'] as const,
  buckets: [0.05, 0.25, 1, 2.5, 5, 10, 20, 30, 45, 60, 90, 120, 180],
});

export const aiTokens = counter({
  name: 'ai_tokens_total',
  help: 'Model tokens, by direction (input, output, cache_read, cache_write)',
  labelNames: ['direction'] as const,
});

export const aiCost = counter({ name: 'ai_cost_usd_total', help: 'Model spend in US dollars, from token usage and list prices' });

export const aiCitationValidity = histogram({
  name: 'ai_citation_validity',
  help: 'Share of an overview’s citations that point at real input posts (1 = all valid)',
  labelNames: ['provider'] as const,
  buckets: [0.5, 0.8, 0.9, 0.95, 0.99, 1],
});

export const aiBudgetRemaining = gauge({ name: 'ai_budget_remaining_usd', help: 'Daily AI budget left today, in US dollars' });

export const overviewsServed = counter({
  name: 'overviews_served_total',
  help: 'Overviews returned to readers, by freshness (fresh, stale). Stale = an update is due but has not landed',
  labelNames: ['scope', 'freshness'] as const,
});

export const overviewAge = histogram({
  name: 'overview_age_seconds',
  help: 'Age of overviews when served',
  labelNames: ['scope'] as const,
  buckets: [60, 300, 900, 3600, 3 * 3600, 6 * 3600, 12 * 3600, 24 * 3600, 3 * 86400, 7 * 86400],
});
