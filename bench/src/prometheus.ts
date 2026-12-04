/** Reads the stack's own Prometheus over exactly the seconds a load test ran. */
import { PROMETHEUS, SCRAPE_SECONDS } from './stack.ts';

export interface Window {
  start: number;
  end: number;
}

async function query(expr: string, at: number): Promise<number | null> {
  const res = await fetch(`${PROMETHEUS}/api/v1/query?query=${encodeURIComponent(expr)}&time=${at}`);
  if (!res.ok) throw new Error(`Prometheus ${res.status}: ${await res.text()}`);
  const body = (await res.json()) as { data: { result: { value: [number, string] }[] } };
  const raw = body.data.result[0]?.value[1];
  const n = Number(raw);
  return raw === undefined || Number.isNaN(n) ? null : n;
}

const READS = 'service="gateway",method="GET",route=~"/v1/.*",route!="/v1/live"';
const quantile = (q: number, metric: string, labels: string) =>
  `histogram_quantile(${q}, sum by (le) (increase(${metric}_bucket{${labels}}[$w])))`;

/** Every server-side number in the report, as the PromQL that produced it. */
export const QUERIES = {
  readP50: quantile(0.5, 'http_server_request_duration_seconds', READS),
  readP95: quantile(0.95, 'http_server_request_duration_seconds', READS),
  readUnder300ms:
    `sum(increase(http_server_request_duration_seconds_bucket{${READS},le="0.3"}[$w])) / ` +
    `sum(increase(http_server_request_duration_seconds_count{${READS}}[$w]))`,
  available:
    `1 - (sum(increase(http_server_requests_total{service="gateway",route=~"/v1/.*",status_class="5xx"}[$w])) or vector(0)) / ` +
    `sum(increase(http_server_requests_total{service="gateway",route=~"/v1/.*"}[$w]))`,
  degradedParts: 'sum(increase(gateway_page_degraded_total[$w])) or vector(0)',
  cacheHitRatio:
    'sum(increase(cache_requests_total{result="hit"}[$w])) / sum(increase(cache_requests_total{result=~"hit|miss"}[$w]))',
  dbQueries: 'sum(increase(db_query_duration_seconds_count[$w]))',
  catalogDbQueries: 'sum(increase(db_query_duration_seconds_count{service="catalog"}[$w]))',
  catalogDbSeconds: 'sum(increase(db_query_duration_seconds_sum{service="catalog"}[$w]))',
  dbP95: quantile(0.95, 'db_query_duration_seconds', ''),
  gatewayCpu: 'max(rate(process_cpu_seconds_total{job="episodic-gateway"}[$w]))',
  // The busiest 15 seconds, not the average over the run.
  gatewayPeakCpu: 'max(max_over_time(rate(process_cpu_seconds_total{job="episodic-gateway"}[15s])[$w:5s]))',
  catalogCpu: 'max(rate(process_cpu_seconds_total{job="episodic-catalog"}[$w]))',
  gatewayMemory: 'max(max_over_time(process_resident_memory_bytes{job="episodic-gateway"}[$w]))',
  sseP95: quantile(0.95, 'sse_delivery_lag_seconds', 'kind="post.created"'),
  sseUnder1s:
    'sum(increase(sse_delivery_lag_seconds_bucket{le="1.0"}[$w])) / sum(increase(sse_delivery_lag_seconds_count[$w]))',
  sseMessages: 'sum(increase(sse_messages_total{kind="post.created"}[$w]))',
  eventLagP95: quantile(0.95, 'event_delivery_lag_seconds', ''),
  eventFailures: 'sum(increase(events_consumed_total{outcome=~"invalid|error|dead_lettered"}[$w])) or vector(0)',
} as const;
export type Measured = Partial<Record<keyof typeof QUERIES, number | null>>;

export async function measure(names: (keyof typeof QUERIES)[], w: Window): Promise<Measured> {
  // One scrape either side of the run, so the first and last requests are counted.
  const seconds = Math.ceil(w.end - w.start) + 2 * SCRAPE_SECONDS;
  const at = w.end + SCRAPE_SECONDS;
  const out: Measured = {};
  for (const name of names) out[name] = await query(QUERIES[name].replaceAll('$w', `${seconds}s`), at);
  return out;
}
