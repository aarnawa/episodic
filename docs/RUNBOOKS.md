# Runbooks

One section per alert. Each alert's `runbook_url` points at an anchor here, and
`pnpm metrics:check` fails if an anchor is missing.

Dashboards are in Grafana under **Episodic** (http://localhost:3001 with the compose
`observability` profile, or `make grafana` on the cluster).

## SLO alerts

SLO alerts come from `deploy/monitoring/slos.yaml`. **BudgetBurn** alerts page: the 30-day
error budget would be gone within days at the current rate. **BudgetAtRisk** alerts open a
ticket: the budget is draining faster than it refills. Start with **Episodic · SLOs**, then
**Episodic · Overview**.

<a id="gateway-availability"></a>
### Gateway availability

More than 0.5% of public API requests are failing with 5xx.

1. **Overview → Server error ratio**: is it the gateway alone, or one service behind it?
2. **Overview → Service-to-service failures**: a target with `timeout` or `error` means that service is down or slow (see [upstream failing](#upstream-failing)).
3. Page endpoints degrade instead of failing when a non-essential service is down. A 5xx on a page means its core service failed: catalog for show and episode pages, identity for profiles.
4. Check recent deploys: `kubectl --context episodic -n episodic rollout history deploy/episodic-gateway`.

<a id="gateway-read-latency"></a>
### Read latency

More than 5% of public GET requests take longer than 300 ms.

1. **Overview → Slowest public routes** names the route.
2. **Service-to-service p95** and **Postgres p95** show which dependency is slow.
3. **Cache hit ratio**: a cold or disabled cache (`CACHE_ENABLED=false`) sends every catalog read to Postgres.
4. HPA at its maximum (**Kubernetes → Available replicas**) means the gateway is CPU-bound; raise `gateway.autoscaling.maxReplicas`.

<a id="live-delivery"></a>
### Live delivery

More than 5% of live updates reach browsers later than one second after they happened.

1. **Experience → Delivery lag**, by kind. Overview updates are slower by nature (they wait for a model call), so look at `post.created` first.
2. Lag on every kind points at Redis pub/sub or gateway CPU. Check `redis_command_duration_seconds` and gateway CPU.
3. Many connections on few pods (**Open live connections**) means the gateway needs more replicas.

<a id="overview-freshness"></a>
### Overview freshness

More than 5% of AI overviews are served while an update has been due for over 15 minutes.

1. **AI → Overview queue**: a growing waiting count means workers can't keep up (see [overview queue backlog](#overview-queue-backlog)).
2. **AI → Generations by outcome**: refusals or invalid citations leave overviews stale (see [AI generations failing](#ai-generations-failing)).
3. A spent budget keeps existing Claude overviews instead of replacing them (see [AI budget exhausted](#ai-budget-exhausted)).

<a id="web-vitals-lcp"></a>
### Web vitals: LCP

Over a day, more than a quarter of page loads took longer than 2.5 s to paint their largest element.

1. **Experience → LCP** by page template shows which page.
2. Compare with **Read latency** for that page's API: slow data shows up as slow paint.
3. Otherwise look at the web build: image sizes, fonts, blocking scripts. Lighthouse CI in `e2e.yml` gives a lab view.

<a id="web-vitals-inp"></a>
### Web vitals: INP

Over a day, more than a quarter of interactions took longer than 200 ms to respond.

1. **Experience → INP** by page template.
2. Usual suspects: long thread renders, the composer, or the episode heatmap re-rendering on hover. Profile that page in the browser's Performance panel.

## Cause alerts

<a id="target-down"></a>
### Target down

Prometheus can't scrape a service.

1. `kubectl --context episodic -n episodic get pods` and `describe` the pod: crash loops, failed probes, OOM kills.
2. `kubectl --context episodic -n episodic logs deploy/<name> --previous` for the last crash.
3. Configuration errors are reported in full at startup (`Invalid configuration: ...`).

<a id="upstream-failing"></a>
### Upstream failing

More than 5% of calls to one service fail or time out.

1. Is the target healthy? `/readyz` reports which dependency (Postgres, Redis) failed.
2. Timeouts without errors mean the target is slow: check its p95 and Postgres p95 on **Overview**.
3. NetworkPolicies only allow gateway → services. A new caller needs a policy change in the chart.

<a id="events-dead-lettered"></a>
### Events dead-lettered

A consumer failed on an event repeatedly, so the event was moved to `dlq:<stream>`.

1. Read the entries: `redis-cli XRANGE dlq:<stream> - +`. Each one holds the event and the last error.
2. Fix the cause (usually a bug, or a referenced row that doesn't exist), then replay with `XADD <stream> * type <type> envelope <json>`. Handlers are idempotent, so replaying is safe.
3. Delete the replayed entries with `XDEL`.

<a id="event-consumer-lagging"></a>
### Event consumer lagging

A consumer group is more than 1000 events behind.

1. **Events → Handler p95**: slow handlers. **Consumed, by outcome**: errors with retries.
2. Pending (unacknowledged) entries that keep growing mean a consumer died mid-batch. They are claimed again after the idle timeout.
3. Journal and discussion consume in-process, so more API replicas also means more consumers.

<a id="overview-queue-backlog"></a>
### Overview queue backlog

More than 100 overview jobs have been waiting for 30 minutes.

1. KEDA should have scaled `insight-worker` (**Events → Insight workers**). If it didn't, check the ScaledObject: `kubectl --context episodic -n episodic describe scaledobject episodic-insight-worker`.
2. Workers at their maximum with the queue still growing: the rate limiter (20 jobs a minute) or the daily budget is the bottleneck. Both are deliberate cost controls, so raise them only on purpose.

<a id="ai-budget-exhausted"></a>
### AI budget exhausted

Today's AI budget (`AI_DAILY_BUDGET_USD`) is spent. This is informational: new scopes get Preview overviews, and existing Claude overviews are kept rather than replaced. The budget resets at midnight UTC.

1. **AI → Spend** shows whether this is real growth or a runaway, for example the same scope regenerating repeatedly.
2. Raise the budget deliberately, in Helm values or the environment, and never above what you are willing to pay a day.

<a id="ai-generations-failing"></a>
### AI generations failing

More than 20% of Claude generations failed in the last hour (with at least 10 attempts).

1. **AI → Generations by outcome** shows the kind of failure:
   - `refusal`: the model declined. With `AI_FALLBACKS=true` (the default), the server-side fallback answers instead, so many refusals means fallbacks are off or failing too.
   - `schema_error`: output didn't match the overview schema. Check `max_tokens` stops in the worker logs.
   - `invalid_citations`: the overview cited posts outside its input. Rejected overviews are retried once.
   - `error`: API or network errors. Check the API key secret and egress NetworkPolicy to `api.anthropic.com`.
2. Worker logs carry the scope key for each failure: `kubectl --context episodic -n episodic logs deploy/episodic-insight-worker | grep 'overview not written'`.

<a id="catalog-source-failing"></a>
### Catalog source failing

More than half of TVmaze calls are failing or rate-limited.

1. **Overview → TVmaze calls** by endpoint and outcome. `rate_limited` means requests are too close together: the client spaces them 550 ms apart and retries 429s.
2. An outage at TVmaze pauses imports and sync. Existing shows keep working, because catalog reads never call TVmaze.
