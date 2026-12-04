import { ALERT_SUFFIX, type SloFile } from './slos.ts';

/**
 * Grafana dashboards as code. Panels flow left to right in 24 columns; a row starts a new
 * line. Every expression here is checked against the metrics catalog by `pnpm metrics:check`.
 */

type Unit = 's' | 'percentunit' | 'reqps' | 'ops' | 'short' | 'currencyUSD' | 'none';
interface Target {
  expr: string;
  legend?: string;
}
interface PanelSpec {
  kind: 'timeseries' | 'stat' | 'row';
  title: string;
  description?: string;
  targets?: Target[];
  unit?: Unit;
  width?: number;
  height?: number;
  /** For stats: green at or above this value (or at or below it with `lowerIsBetter`). */
  good?: number;
  lowerIsBetter?: boolean;
  stack?: boolean;
  min?: number;
  max?: number;
}

const R = '$__rate_interval';
const ts = (title: string, targets: Target[], unit: Unit, extra: Partial<PanelSpec> = {}): PanelSpec => ({ kind: 'timeseries', title, targets, unit, ...extra });
const stat = (title: string, expr: string, unit: Unit, extra: Partial<PanelSpec> = {}): PanelSpec => ({ kind: 'stat', title, targets: [{ expr }], unit, width: 6, height: 5, ...extra });
const row = (title: string): PanelSpec => ({ kind: 'row', title });
const q = (expr: string, legend?: string): Target => ({ expr, legend });
const p = (quantile: number, bucketExpr: string, by: string) => `histogram_quantile(${quantile}, sum by (${by}, le) (rate(${bucketExpr}[${R}])))`;

function layout(specs: PanelSpec[]) {
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  let id = 1;
  return specs.map((spec) => {
    if (spec.kind === 'row') {
      if (x > 0) y += rowHeight;
      const panel = { id: id++, type: 'row', title: spec.title, collapsed: false, gridPos: { x: 0, y, w: 24, h: 1 }, panels: [] };
      y += 1;
      x = 0;
      rowHeight = 0;
      return panel;
    }
    const w = spec.width ?? 12;
    const h = spec.height ?? 8;
    if (x + w > 24) {
      x = 0;
      y += rowHeight;
      rowHeight = 0;
    }
    const gridPos = { x, y, w, h };
    x += w;
    rowHeight = Math.max(rowHeight, h);
    const thresholds =
      spec.good === undefined
        ? { mode: 'absolute', steps: [{ color: 'text', value: null }] }
        : spec.lowerIsBetter
          ? { mode: 'absolute', steps: [{ color: 'green', value: null }, { color: 'red', value: spec.good }] }
          : { mode: 'absolute', steps: [{ color: 'red', value: null }, { color: 'green', value: spec.good }] };
    const common = {
      id: id++,
      type: spec.kind,
      title: spec.title,
      ...(spec.description ? { description: spec.description } : {}),
      datasource: { type: 'prometheus', uid: '${datasource}' },
      gridPos,
      targets: (spec.targets ?? []).map((t, i) => ({
        refId: String.fromCharCode(65 + i),
        datasource: { type: 'prometheus', uid: '${datasource}' },
        expr: t.expr,
        legendFormat: t.legend ?? '__auto',
        range: true,
      })),
    };
    if (spec.kind === 'stat') {
      return {
        ...common,
        fieldConfig: { defaults: { unit: spec.unit, decimals: 2, thresholds, color: { mode: 'thresholds' } }, overrides: [] },
        options: { reduceOptions: { calcs: ['lastNotNull'], fields: '', values: false }, colorMode: 'value', graphMode: 'none', textMode: 'auto' },
      };
    }
    return {
      ...common,
      fieldConfig: {
        defaults: {
          unit: spec.unit,
          ...(spec.min !== undefined ? { min: spec.min } : { min: 0 }),
          ...(spec.max !== undefined ? { max: spec.max } : {}),
          thresholds,
          custom: { lineWidth: 1, fillOpacity: spec.stack ? 60 : 8, showPoints: 'never', stacking: { mode: spec.stack ? 'normal' : 'none', group: 'A' } },
        },
        overrides: [],
      },
      options: { legend: { displayMode: 'list', placement: 'bottom', showLegend: true }, tooltip: { mode: 'multi', sort: 'desc' } },
    };
  });
}

function dashboard(uid: string, title: string, description: string, specs: PanelSpec[], time = 'now-6h') {
  return {
    uid,
    title,
    description,
    tags: ['episodic'],
    timezone: 'browser',
    editable: true,
    graphTooltip: 1,
    refresh: '30s',
    schemaVersion: 39,
    version: 1,
    time: { from: time, to: 'now' },
    templating: {
      list: [{ name: 'datasource', label: 'Data source', type: 'datasource', query: 'prometheus', hide: 0, current: {} }],
    },
    annotations: { list: [] },
    links: [{ title: 'Episodic', type: 'dashboards', tags: ['episodic'], asDropdown: true }],
    panels: layout(specs),
  };
}

const overview = () =>
  dashboard('episodic-overview', 'Episodic · Overview', 'Golden signals for every service and the dependencies behind them.', [
    row('Traffic and errors'),
    ts('Requests per second', [q(`sum by (service) (rate(http_server_requests_total[${R}]))`, '{{service}}')], 'reqps', { width: 8 }),
    ts('Server error ratio (5xx)', [q(`sum by (service) (rate(http_server_requests_total{status_class="5xx"}[${R}])) / sum by (service) (rate(http_server_requests_total[${R}]))`, '{{service}}')], 'percentunit', { width: 8 }),
    ts('p95 latency', [q(p(0.95, 'http_server_request_duration_seconds_bucket', 'service'), '{{service}}')], 's', { width: 8 }),
    ts('Slowest public routes (p95)', [q(`topk(8, ${p(0.95, 'http_server_request_duration_seconds_bucket{service="gateway",route!="/v1/live"}', 'route')})`, '{{route}}')], 's'),
    ts('Page parts left out', [q(`sum by (page, part) (rate(gateway_page_degraded_total[${R}]))`, '{{page}} without {{part}}')], 'ops', { description: 'The page still rendered; this part was missing because its service failed or was slow.' }),
    row('Dependencies'),
    ts('Service-to-service p95', [q(p(0.95, 'upstream_request_duration_seconds_bucket', 'target'), '{{target}}')], 's', { width: 8 }),
    ts('Service-to-service failures', [q(`sum by (target, status_class) (rate(upstream_request_duration_seconds_count{status_class=~"5xx|timeout|error"}[${R}]))`, '{{target}} {{status_class}}')], 'ops', { width: 8 }),
    ts('Cache hit ratio', [q(`sum by (cache) (rate(cache_requests_total{result="hit"}[${R}])) / sum by (cache) (rate(cache_requests_total{result=~"hit|miss"}[${R}]))`, '{{cache}}')], 'percentunit', { width: 8, max: 1 }),
    ts('Postgres p95 by statement', [q(p(0.95, 'db_query_duration_seconds_bucket', 'service, operation'), '{{service}} {{operation}}')], 's', { width: 8 }),
    ts('Redis p95 (top commands)', [q(`topk(8, ${p(0.95, 'redis_command_duration_seconds_bucket', 'command')})`, '{{command}}')], 's', { width: 8 }),
    ts('TVmaze calls', [q(`sum by (endpoint, outcome) (rate(catalog_provider_requests_total[${R}]))`, '{{endpoint}} {{outcome}}')], 'ops', { width: 8 }),
    row('Kubernetes'),
    ts('Available replicas', [q('sum by (deployment) (kube_deployment_status_replicas_available{deployment=~"episodic-.*"})', '{{deployment}}')], 'short', { width: 8 }),
    ts('CPU by pod', [q(`sum by (pod) (rate(container_cpu_usage_seconds_total{pod=~"episodic-.*",container!=""}[${R}]))`, '{{pod}}')], 'short', { width: 8 }),
    ts('Memory by pod', [q('sum by (pod) (container_memory_working_set_bytes{pod=~"episodic-.*",container!=""})', '{{pod}}')], 'short', { width: 8 }),
  ]);

function slos(file: SloFile) {
  const specs: PanelSpec[] = [];
  for (const slo of file.slos) {
    const sel = `{slo="${slo.id}"}`;
    const ratio30d = `sum_over_time(slo:sli_error:rate5m${sel}[30d]) / sum_over_time(slo:sli_total:rate5m${sel}[30d])`;
    const budget = 1 - slo.objective;
    specs.push(
      row(`${slo.name} · objective ${Number((slo.objective * 100).toPrecision(6))}%`),
      stat('SLI, last 30 days', `1 - (${ratio30d})`, 'percentunit', { good: slo.objective, description: slo.description }),
      stat('Error budget left', `1 - ((${ratio30d}) / (1 - max(slo:objective:ratio${sel})))`, 'percentunit', { good: 0 }),
      stat('Burn rate, 1h', `max(slo:sli_error:ratio_rate1h${sel}) / ${Number(budget.toPrecision(6))}`, 'none', { good: 1, lowerIsBetter: true }),
      stat('Alerts firing', `count(ALERTS{alertstate="firing",alertname=~"${slo.alert}(${ALERT_SUFFIX.page}|${ALERT_SUFFIX.ticket})"}) or vector(0)`, 'none', { good: 1, lowerIsBetter: true }),
      ts(
        'Error ratio vs. budget',
        [
          q(`max(slo:sli_error:ratio_rate5m${sel})`, '5m'),
          q(`max(slo:sli_error:ratio_rate1h${sel})`, '1h'),
          q(`1 - max(slo:objective:ratio${sel})`, 'budget'),
        ],
        'percentunit',
        { width: 24, height: 7 },
      ),
    );
  }
  return dashboard('episodic-slos', 'Episodic · SLOs', 'Service level objectives, error budgets and burn rates (generated from deploy/monitoring/slos.yaml).', specs, 'now-7d');
}

const events = () =>
  dashboard('episodic-events', 'Episodic · Events and jobs', 'Redis Streams between services, and BullMQ background jobs.', [
    row('Event bus'),
    ts('Published', [q(`sum by (type) (rate(events_published_total[${R}]))`, '{{type}}')], 'ops', { stack: true }),
    ts('Consumed, by outcome', [q(`sum by (consumer, outcome) (rate(events_consumed_total[${R}]))`, '{{consumer}} {{outcome}}')], 'ops'),
    ts('Consumer lag (undelivered)', [q('max by (stream, consumer) (event_consumer_lag)', '{{consumer}} ← {{stream}}')], 'short', { width: 8 }),
    ts('Pending (unacknowledged)', [q('max by (stream, consumer) (event_consumer_pending)', '{{consumer}} ← {{stream}}')], 'short', { width: 8 }),
    ts('Dead-lettered', [q('max by (stream) (event_dlq_size)', 'dlq:{{stream}}')], 'short', { width: 8, good: 1, lowerIsBetter: true }),
    ts('Handler p95', [q(p(0.95, 'event_processing_duration_seconds_bucket', 'consumer'), '{{consumer}}')], 's'),
    ts('End-to-end event latency p95', [q(p(0.95, 'event_delivery_lag_seconds_bucket', 'consumer'), '{{consumer}}')], 's', { description: 'From the event happening to the consumer finishing with it.' }),
    row('Background jobs'),
    ts('Jobs by state', [q('max by (queue, state) (queue_jobs)', '{{queue}} {{state}}')], 'short', { width: 8 }),
    ts('Job p95', [q(p(0.95, 'job_duration_seconds_bucket', 'queue, name'), '{{queue}} {{name}}')], 's', { width: 8 }),
    ts('Job failures', [q(`sum by (queue, name) (rate(job_duration_seconds_count{outcome="error"}[${R}]))`, '{{queue}} {{name}}')], 'ops', { width: 8 }),
    ts('Insight workers (KEDA)', [q('sum(kube_deployment_status_replicas_available{deployment=~"episodic-insight-worker"})', 'replicas'), q('max(queue_jobs{queue="insight-overviews",state="waiting"})', 'waiting jobs')], 'short', { width: 24, height: 7 }),
  ]);

const experience = () =>
  dashboard('episodic-experience', 'Episodic · Live updates and experience', 'Live updates, real-user web vitals and what people are doing.', [
    row('Live updates'),
    ts('Open live connections', [q('sum(sse_connections_active)', 'connections')], 'short', { width: 8 }),
    ts('Delivery lag', [q(p(0.5, 'sse_delivery_lag_seconds_bucket', 'kind'), 'p50 {{kind}}'), q(p(0.95, 'sse_delivery_lag_seconds_bucket', 'kind'), 'p95 {{kind}}')], 's', { width: 8 }),
    ts('Messages delivered', [q(`sum by (kind) (rate(sse_messages_total[${R}]))`, '{{kind}}')], 'ops', { width: 8 }),
    row('Real-user web vitals (p75)'),
    ts('LCP', [q(p(0.75, 'rum_web_vital_seconds_bucket{metric="LCP"}', 'route'), '{{route}}')], 's', { width: 8, good: 2.5, lowerIsBetter: true }),
    ts('INP', [q(p(0.75, 'rum_web_vital_seconds_bucket{metric="INP"}', 'route'), '{{route}}')], 's', { width: 8, good: 0.2, lowerIsBetter: true }),
    ts('CLS', [q(p(0.75, 'rum_cls_bucket', 'route'), '{{route}}')], 'none', { width: 8, good: 0.1, lowerIsBetter: true }),
    row('Activity'),
    ts('Episodes logged', [q(`sum by (kind) (rate(journal_logs_total[${R}]))`, '{{kind}}')], 'ops', { width: 8 }),
    ts('Posts and votes', [q(`sum by (scope) (rate(discussion_posts_total[${R}]))`, 'posts in {{scope}} threads'), q(`sum by (value) (rate(discussion_votes_total[${R}]))`, 'votes {{value}}')], 'ops', { width: 8 }),
    ts('Spoiler shield', [q(`sum by (target) (rate(spoiler_shield_locks_total[${R}]))`, '{{target}}')], 'ops', { width: 8 }),
    ts('Sign-ins and sign-ups', [q(`sum by (via) (rate(gateway_sessions_created_total[${R}]))`, '{{via}}'), q(`sum by (outcome) (rate(identity_credential_checks_total{outcome!="ok"}[${R}]))`, 'failed: {{outcome}}')], 'ops', { width: 8 }),
    ts('Rate-limited', [q(`sum by (bucket) (rate(gateway_rate_limited_total[${R}]))`, '{{bucket}}')], 'ops', { width: 8 }),
    ts('Reports', [q(`sum by (reason) (rate(discussion_reports_total[${R}]))`, '{{reason}}')], 'ops', { width: 8 }),
  ]);

const ai = () =>
  dashboard('episodic-ai', 'Episodic · AI overviews', 'What the AI overviews cost, how they come out, and how fresh they are.', [
    row('Spend'),
    stat('Spend, last 24h', 'sum(increase(ai_cost_usd_total[24h]))', 'currencyUSD'),
    stat('Budget left today', 'min(ai_budget_remaining_usd)', 'currencyUSD', { good: 0.25 }),
    stat('Cost per overview (24h)', 'sum(increase(ai_cost_usd_total[24h])) / sum(increase(ai_requests_total{provider="claude",outcome=~"success|fallback"}[24h]))', 'currencyUSD', { good: 0.1, lowerIsBetter: true }),
    stat('Prompt cache read share (24h)', 'sum(increase(ai_tokens_total{direction="cache_read"}[24h])) / sum(increase(ai_tokens_total{direction=~"input|cache_read|cache_write"}[24h]))', 'percentunit'),
    ts('Tokens', [q(`sum by (direction) (rate(ai_tokens_total[${R}]))`, '{{direction}}')], 'short', { stack: true }),
    ts('Spend rate (USD per hour)', [q(`sum(rate(ai_cost_usd_total[${R}])) * 3600`, 'USD/h')], 'currencyUSD'),
    row('Quality'),
    ts('Generations by outcome', [q(`sum by (provider, outcome) (increase(ai_requests_total[1h]))`, '{{provider}} {{outcome}}')], 'short', { width: 8, stack: true }),
    ts('Citation validity (p05)', [q('histogram_quantile(0.05, sum by (provider, le) (rate(ai_citation_validity_bucket[1h])))', '{{provider}}')], 'percentunit', { width: 8, min: 0, max: 1, good: 0.95 }),
    ts('Generation time p95', [q(p(0.95, 'ai_generation_duration_seconds_bucket', 'provider'), '{{provider}}')], 's', { width: 8 }),
    row('Freshness'),
    ts('Overviews served', [q(`sum by (freshness) (rate(overviews_served_total[${R}]))`, '{{freshness}}')], 'ops', { width: 8, stack: true }),
    ts('Age when served (p50, p95)', [q(p(0.5, 'overview_age_seconds_bucket', 'scope'), 'p50 {{scope}}'), q(p(0.95, 'overview_age_seconds_bucket', 'scope'), 'p95 {{scope}}')], 's', { width: 8 }),
    ts('Overview queue', [q('max by (state) (queue_jobs{queue="insight-overviews"})', '{{state}}')], 'short', { width: 8 }),
  ]);

export function buildDashboards(file: SloFile): Record<string, unknown> {
  return {
    'overview.json': overview(),
    'slos.json': slos(file),
    'events.json': events(),
    'experience.json': experience(),
    'ai.json': ai(),
  };
}
