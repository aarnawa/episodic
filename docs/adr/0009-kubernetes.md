# 0009. minikube and Helm locally, kind in CI

Status: Accepted

## Decision
- **One chart.** A single Helm chart (`deploy/helm/episodic`) deploys:
  - every service and worker, plus Postgres and Redis as StatefulSets;
  - probes, HPAs, a KEDA ScaledObject for the insight worker and PodDisruptionBudgets;
  - default-deny NetworkPolicies;
  - a Gateway API `Gateway` and `HTTPRoute`;
  - ServiceMonitors, PrometheusRules and Grafana dashboards.
- **A dedicated profile.** Locally, `make cluster-up` creates a minikube profile named `episodic`, using Calico so NetworkPolicies are enforced.
  - `make cluster-up` remembers your current kubectl context and puts it back. `--keep-context` alone wasn't enough: restarting a stopped profile still switched it.
  - Every `kubectl` and `helm` call in the Makefile names its context.
  - The `context-guard` target refuses to run unless that context has the right name and its server is on this machine.
- **Migrations run in an init container** in each service's pods, under a Postgres advisory lock. Helm hook Jobs were the first plan. A pre-install hook runs before the chart's own Postgres exists, though, so a fresh install would deadlock. With init containers, a new version's pods migrate before they serve, and concurrent pods wait for the lock instead of racing.
- **Add-on objects render only when their CRDs exist.** The chart checks `.Capabilities` before rendering ServiceMonitors, PrometheusRules, the KEDA ScaledObject and the Gateway resources. On a bare cluster it still installs: the insight worker runs a fixed replica count, and NOTES.txt lists what was skipped.
- **Images are tagged by content.** The tag is a hash of every image input (`scripts/image-tag.sh`), so a changed tree gets a new tag and `make deploy` rolls it out. An unchanged tree reuses the images already in the cluster.
- **CI** installs the same chart and add-ons on kind (`CLUSTER=kind`), with the Preview AI provider. kind's own network layer enforces NetworkPolicies, so it doesn't need Calico.
- **One check for any cluster.** `make verify` (`scripts/cluster-check.ts`) runs the same way locally and in CI:
  - every workload is ready, and requests arrive through the Gateway;
  - demo data loads, a new post arrives live, and an AI overview appears with working citations;
  - Prometheus scrapes every service, rules are healthy and the right counters moved;
  - Grafana has the dashboards, and every autoscaler can read its metric;
  - KEDA adds insight workers when jobs queue up;
  - pods that shouldn't reach the data stores can't;
  - the episode page survives losing the discussion service.

## Consequences
- **Memory.** The add-ons are Envoy Gateway, kube-prometheus-stack, KEDA, Calico and optionally Tempo. With Episodic, the cluster uses about 3.5 GiB. The profile defaults to 4 CPUs and 5 GiB, which fits a laptop with 8 GiB given to Docker. `CPUS` and `MEMORY` raise it.
- **Lean add-on settings.** Settings live in `deploy/cluster/values/`:
  - node-exporter and the control-plane scrapers minikube doesn't expose are off;
  - Envoy proxies request 64 MiB instead of the default 512 MiB.
- **Internet egress.** NetworkPolicy can't match hostnames. The catalog and insight workers may reach any public address on port 443, but nothing private. With a DNS-aware CNI (Cilium, or Calico Enterprise) this narrows to `api.tvmaze.com` and `api.anthropic.com`.
- **Reaching the app.** The Gateway's Envoy service is ClusterIP. `make open` port-forwards it, so no LoadBalancer or `minikube tunnel` is needed.
- **The Anthropic key** reaches the cluster only through `make ai-secret`. It is piped from your shell and applied server-side, so it never appears in values, git, command lines or the last-applied annotation. Only the insight worker mounts it.
