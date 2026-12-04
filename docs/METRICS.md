# Metrics

Episodic's numbers are meant to be checked, not taken on trust. This page covers what is
measured, the objectives, and the checks that keep code, alerts and dashboards honest.

## Where things live

| What | Where |
|---|---|
| Every metric: type, labels, allowed label values, meaning | [`deploy/monitoring/metrics-catalog.yaml`](../deploy/monitoring/metrics-catalog.yaml) |
| SLO definitions | [`deploy/monitoring/slos.yaml`](../deploy/monitoring/slos.yaml) |
| Generated SLO recording rules and burn-rate alerts | [`deploy/monitoring/rules/slos.yaml`](../deploy/monitoring/rules/slos.yaml) (do not edit) |
| Cause alerts: event bus, queues, AI, upstreams | [`deploy/monitoring/rules/platform.yaml`](../deploy/monitoring/rules/platform.yaml) |
| Alert unit tests | [`deploy/monitoring/tests/`](../deploy/monitoring/tests/) |
| Grafana dashboards (generated) | [`deploy/monitoring/dashboards/`](../deploy/monitoring/dashboards/), built from [`scripts/monitoring/dashboards.ts`](../scripts/monitoring/dashboards.ts) |
| What to do when an alert fires | [`RUNBOOKS.md`](RUNBOOKS.md) |

## Service level objectives

All windows are 30 days.

| SLO | Objective | Measured as | Alerts |
|---|---|---|---|
| Gateway availability | 99.5% | public `/v1` requests that are not 5xx | page + ticket |
| Read latency | 95% under 300 ms | public GET requests, live streams excluded | page + ticket |
| Live delivery | 95% within 1 s | SSE writes within 1 s of the event's `occurredAt` | page + ticket |
| Overview freshness | 95% fresh | overviews served without a due update outstanding for more than 15 min | ticket |
| LCP | p75 ≤ 2.5 s | real-browser page loads | ticket, daily |
| INP | p75 ≤ 200 ms | real-browser interactions | ticket, daily |

**Alerting** uses multi-window, multi-burn-rate rules from the Google SRE workbook:
- **Page:** 14.4× the budget over 1 h and 5 m, or 6× over 6 h and 30 m.
- **Ticket:** 3× over 1 d and 2 h, or 1× over 3 d and 6 h.

Both windows of a pair must exceed the threshold, so alerts fire quickly and clear quickly. Pairs that would need an error ratio above 100% are dropped. For example, a 75% objective can't page at 14.4×.

Every percentile objective is expressed as "share of samples under the threshold", using a histogram bucket edge. The 300 ms, 1 s, 2.5 s and 200 ms thresholds are bucket boundaries, and the metrics check fails if a bucket edge moves.

## How the metrics are validated

| Check | Command | What it proves |
|---|---|---|
| Catalog drift | `pnpm metrics:check` | Every metric defined in code is in the catalog with the same type and label names, and every catalog entry exists in code. |
| PromQL references | `pnpm metrics:check` | Every expression in the rules and dashboards (163 today) uses only catalogued metrics or recording rules, only declared labels, and only allowed values in exact matchers. A typo such as `outcome="sucess"` fails. |
| SLO bucket edges | `pnpm metrics:check` | Each `le="X"` threshold is a real bucket boundary of that histogram. |
| Runbooks | `pnpm metrics:check` | Every alert links to a section that exists in `RUNBOOKS.md`. |
| Generated files current | `pnpm monitoring:check` | `rules/slos.yaml` and the dashboards match their sources. |
| Metric contract | `pnpm test` (gateway suite) | After real traffic through all six services, every exported series is catalogued and every label value is allowed, so cardinality stays bounded. Counter and histogram movement is asserted alongside the behaviour that should cause it: sign-ins, rate limits, page degradation, SSE delivery lag and RUM. |
| Alert behaviour | `pnpm monitoring:test` | promtool runs synthetic traffic through the rules. Each SLO alert fires when its objective is broken and stays quiet when it is met. Excluded traffic (live streams, writes, internal services, unmatched routes) provably doesn't count. |
| Rule syntax | `promtool check rules` (in CI) | All 67 rules parse. |
| Speed under load | `pnpm bench` | k6 runs fixed traffic and passes or fails against the SLO targets. The same seconds are then read from Prometheus, so two independent measurements sit side by side in [BENCHMARKS.md](BENCHMARKS.md). |
| Benchmark page is honest | `pnpm bench:check` | Every number in BENCHMARKS.md comes from `benchmarks/latest.json`. An edited page fails. |
| Overview quality | `pnpm ai-eval` | Scores the overview writers on discussions with known answers. The scorer has its own tests: wrong citations, made-up citations and obeyed orders must lose points. |
| Page speed | `pnpm budgets` | Lighthouse limits for loading, layout shift, blocking time and download size. |

## Running the stack locally

```bash
docker compose -f deploy/compose/docker-compose.yml --profile app --profile observability up -d --build
```

The `app` profile runs every service and worker from the production images. Each service migrates first, as the init container does in Kubernetes. The gateway listens on http://localhost:4000. On Kubernetes, `make grafana` and `make prometheus` port-forward the cluster's own stack.

- **Prometheus:** http://localhost:9091 (9091 on the host, because 9090 is often taken).
- **Grafana:** http://localhost:3001. Anonymous users can view; the admin password is `GRAFANA_ADMIN_PASSWORD`, defaulting to `episodic-local`.
- **Tempo:** http://localhost:3200. Set `OTEL_EXPORTER_OTLP_ENDPOINT=http://tempo:4318` on the services to send traces. The trace context travels through HTTP calls and through Redis Stream events (`traceparent` in the envelope), so a post's trace continues into the insight worker.

**Dashboards:**
- **Overview:** golden signals and dependencies.
- **SLOs:** SLI, budget left and burn rate for each objective.
- **Events and jobs.**
- **Live updates and experience:** SSE and web vitals.
- **AI overviews:** spend, cost per overview, prompt cache share, citation validity and freshness.

## Adding a metric

1. Define it in code with `counter`, `gauge` or `histogram` from `@episodic/service-kit`, using bounded labels only. Use route templates, never raw URLs, and no ids.
2. Add it to `metrics-catalog.yaml` with its type, labels and allowed values.
3. Run `pnpm metrics:check`, and assert it moves in the service's tests with `metricValue()`.
4. If a dashboard or alert uses it, edit `scripts/monitoring/dashboards.ts` or `slos.yaml`, then run `pnpm monitoring:build` and `pnpm monitoring:test`.
