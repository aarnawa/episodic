# 0008. Metrics are contracts

Status: Accepted

## Decision
`deploy/monitoring/metrics-catalog.yaml` lists every metric with its type, labels and allowed label values. It is checked from four directions:
1. **Contract tests:** integration tests act, scrape `/metrics`, and assert the right series moved.
2. **Drift check:** what services expose equals what the catalog lists; labels stay within their allowed values.
3. **Query check:** every PromQL expression in rules and dashboards references only catalogued metrics.
4. **Rule tests:** `promtool test rules` proves SLO alerts fire on synthetic burns and stay quiet otherwise.

Performance claims come only from `pnpm bench`. It runs k6 with pass/fail thresholds, reads server-side numbers from Prometheus for the same window, and writes `docs/BENCHMARKS.md` with the commit, limits, dataset and commands.

It runs on Docker Compose rather than a cluster, so anyone with Docker can repeat it and no Kubernetes noise gets in. The images, memory limits and settings match the Helm chart. Autoscaling is checked separately, on kind in CI.

## Consequences
- Route labels use the route template, never the raw URL, so cardinality is bounded.
- No number appears in the docs or UI that a reader cannot regenerate.
