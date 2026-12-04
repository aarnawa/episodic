import client, { Counter, Gauge, Histogram, Registry, type CounterConfiguration, type GaugeConfiguration, type HistogramConfiguration } from 'prom-client';

/**
 * One registry per process. Every metric name used anywhere must appear in
 * deploy/monitoring/metrics-catalog.yaml; `scripts/check-metrics-catalog.ts` and the
 * metric contract tests fail the build when they drift apart.
 */
export const registry = new Registry();

let defaultsCollected = false;

export function initMetrics(service: string): Registry {
  registry.setDefaultLabels({ service });
  if (!defaultsCollected) {
    client.collectDefaultMetrics({ register: registry });
    defaultsCollected = true;
  }
  return registry;
}

/** Latency buckets in seconds. 0.3 is the read-latency SLO threshold, so it must stay a bucket edge. */
export const LATENCY_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.2, 0.3, 0.5, 0.75, 1, 2.5, 5, 10];

function existing<T>(name: string): T | undefined {
  return registry.getSingleMetric(name) as T | undefined;
}

export function counter<L extends string>(cfg: Omit<CounterConfiguration<L>, 'registers'>): Counter<L> {
  return existing<Counter<L>>(cfg.name) ?? new Counter({ ...cfg, registers: [registry] });
}

export function gauge<L extends string>(cfg: Omit<GaugeConfiguration<L>, 'registers'>): Gauge<L> {
  return existing<Gauge<L>>(cfg.name) ?? new Gauge({ ...cfg, registers: [registry] });
}

export function histogram<L extends string>(
  cfg: Omit<HistogramConfiguration<L>, 'registers'>,
): Histogram<L> {
  return (
    existing<Histogram<L>>(cfg.name) ??
    new Histogram({ buckets: LATENCY_BUCKETS, ...cfg, registers: [registry] })
  );
}

export const statusClass = (status: number): string => `${Math.floor(status / 100)}xx`;

// Shared metrics every service exposes.
export const httpDuration = histogram({
  name: 'http_server_request_duration_seconds',
  help: 'Time to serve an HTTP request, by route template',
  labelNames: ['route', 'method', 'status_class'] as const,
});

export const httpRequests = counter({
  name: 'http_server_requests_total',
  help: 'HTTP requests served, by route template and status class',
  labelNames: ['route', 'method', 'status_class'] as const,
});

export const upstreamDuration = histogram({
  name: 'upstream_request_duration_seconds',
  help: 'Time for a call to another service, by target and route template',
  labelNames: ['target', 'route', 'method', 'status_class'] as const,
});

export const dbDuration = histogram({
  name: 'db_query_duration_seconds',
  help: 'Postgres query time, by statement kind',
  labelNames: ['operation'] as const,
  buckets: [0.0005, 0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
});

export const redisDuration = histogram({
  name: 'redis_command_duration_seconds',
  help: 'Redis command time, by command',
  labelNames: ['command'] as const,
  buckets: [0.0002, 0.0005, 0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.5, 1, 5],
});

export const cacheRequests = counter({
  name: 'cache_requests_total',
  help: 'Read-through cache lookups, by cache and result (hit, miss, bypass)',
  labelNames: ['cache', 'result'] as const,
});

export const buildInfo = gauge({
  name: 'episodic_build_info',
  help: 'Always 1; labels carry the running version',
  labelNames: ['version', 'commit'] as const,
});
