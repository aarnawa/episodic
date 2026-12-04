# Episodic on a local Kubernetes cluster.
#
# Everything here runs against a dedicated minikube profile, "episodic". Every kubectl and
# helm call names that context explicitly and `cluster-up` puts your current context back,
# so other clusters on this machine (and whatever kubectl points at) are never touched.
#
#   make cluster-up images deploy verify open
#
# CLUSTER=kind uses a kind cluster named "episodic" instead. CI does this.
#
# `make help` lists every target.

# Any failing command stops the target. The flags are part of SHELL because macOS ships Make
# 3.81, which ignores .SHELLFLAGS.
SHELL := /bin/bash -euo pipefail
.DEFAULT_GOAL := help
MAKEFLAGS += --no-print-directory

# Cluster size. The add-ons plus Episodic use about 3.5 GiB; raise these if Docker has room.
CLUSTER ?= minikube
PROFILE ?= episodic
CPUS ?= 4
MEMORY ?= 5g
DISK ?= 30g
KUBERNETES_VERSION ?=
KIND_IMAGE ?= kindest/node:v1.36.4@sha256:099e049362a1526b2db71494e1947aae99bd16290d7c895f2b7ea312e3cbfaed
# Set TEMPO=1 to install Tempo and send traces to it.
TEMPO ?= 0

NAMESPACE ?= episodic
RELEASE ?= episodic
# Extra flags for `helm upgrade`, e.g. HELM_ARGS="--set logLevel=debug".
HELM_ARGS ?=
APP_PORT ?= 8080
GRAFANA_PORT ?= 3002
PROMETHEUS_PORT ?= 9092

ENVOY_GATEWAY_VERSION ?= 1.10.0
KUBE_PROMETHEUS_STACK_VERSION ?= 94.4.0
KEDA_VERSION ?= 2.21.1
METRICS_SERVER_VERSION ?= 3.14.0
TEMPO_CHART_VERSION ?= 3.2.1
KUBECONFORM_IMAGE ?= ghcr.io/yannh/kubeconform:v0.7.0

ifeq ($(filter minikube kind,$(CLUSTER)),)
$(error CLUSTER must be minikube or kind, not "$(CLUSTER)")
endif
kind_on = $(filter kind,$(CLUSTER))
CONTEXT := $(if $(kind_on),kind-$(PROFILE),$(PROFILE))
MINIKUBE := minikube -p $(PROFILE)
KUBECTL := kubectl --context $(CONTEXT)
HELM := helm --kube-context $(CONTEXT)

SERVICES := gateway identity catalog journal discussion insight
# The web image is built and deployed once apps/web has its Dockerfile.
WEB := $(if $(wildcard deploy/docker/Dockerfile.web),true,false)
# A content hash of the image inputs: a change gets a new tag, so deploys roll it out.
TAG ?= $(shell scripts/image-tag.sh)
CHART := deploy/helm/episodic
CRD_SCHEMAS := https://raw.githubusercontent.com/datreeio/CRDs-catalog/main/{{.Group}}/{{.ResourceKind}}_{{.ResourceAPIVersion}}.json
# The add-on APIs the chart renders against when it validates offline.
CHART_APIS := -a monitoring.coreos.com/v1/ServiceMonitor -a monitoring.coreos.com/v1/PrometheusRule \
  -a keda.sh/v1alpha1/ScaledObject -a gateway.networking.k8s.io/v1/Gateway -a gateway.networking.k8s.io/v1/HTTPRoute
tempo_on = $(filter 1 true yes,$(TEMPO))

.PHONY: help
help: ## Show the targets
	@awk 'BEGIN { FS = ":.*## " } /^[a-z][a-z0-9-]*:.*## / { printf "  \033[1m%-13s\033[0m %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

# ── Cluster ────────────────────────────────────────────────────────────────────────────────

.PHONY: cluster-up
cluster-up: ## Start the "episodic" cluster and install the add-ons
	@# minikube's --keep-context isn't enough: restarting a stopped profile still switched the
	@# context, and kind always switches it. So remember it and put it back, even on failure.
	@before=$$(kubectl config current-context 2>/dev/null || true); \
	restore() { \
	  now=$$(kubectl config current-context 2>/dev/null || true); \
	  if [[ -n "$$before" && "$$now" != "$$before" ]]; then \
	    kubectl config use-context "$$before" >/dev/null; \
	    echo "kubectl context restored to $$before"; \
	  fi; \
	}; \
	trap restore EXIT; \
	if [[ "$(CLUSTER)" == kind ]]; then \
	  if kind get clusters 2>/dev/null | grep -x "$(PROFILE)" >/dev/null; then \
	    echo "kind cluster $(PROFILE) is already running"; \
	  else \
	    kind create cluster --name $(PROFILE) --image $(KIND_IMAGE) --wait 3m; \
	  fi; \
	elif $(MINIKUBE) status >/dev/null 2>&1; then \
	  echo "minikube profile $(PROFILE) is already running"; \
	else \
	  $(MINIKUBE) start --driver=docker --cni=calico --cpus=$(CPUS) --memory=$(MEMORY) \
	    --disk-size=$(DISK) --addons=metrics-server --keep-context \
	    $(if $(KUBERNETES_VERSION),--kubernetes-version=$(KUBERNETES_VERSION)); \
	fi
	@$(MAKE) addons

.PHONY: addons
addons: context-guard ## Install Envoy Gateway, kube-prometheus-stack, KEDA (and Tempo with TEMPO=1)
	$(if $(kind_on),$(HELM) upgrade --install metrics-server metrics-server \
	  --repo https://kubernetes-sigs.github.io/metrics-server/ --version $(METRICS_SERVER_VERSION) \
	  -n kube-system --set 'args={--kubelet-insecure-tls}' --wait --timeout 5m)
	$(HELM) upgrade --install envoy-gateway oci://docker.io/envoyproxy/gateway-helm \
	  --version $(ENVOY_GATEWAY_VERSION) -n envoy-gateway-system --create-namespace \
	  -f deploy/cluster/values/envoy-gateway.yaml --wait --timeout 5m
	$(KUBECTL) apply -f deploy/cluster/manifests/gatewayclass.yaml
	$(if $(tempo_on),$(HELM) upgrade --install tempo oci://ghcr.io/grafana-community/helm-charts/tempo \
	  --version $(TEMPO_CHART_VERSION) -n monitoring --create-namespace \
	  -f deploy/cluster/values/tempo.yaml --wait --timeout 5m)
	$(HELM) upgrade --install kube-prometheus-stack \
	  oci://ghcr.io/prometheus-community/charts/kube-prometheus-stack \
	  --version $(KUBE_PROMETHEUS_STACK_VERSION) -n monitoring --create-namespace \
	  -f deploy/cluster/values/kube-prometheus-stack.yaml \
	  $(if $(tempo_on),-f deploy/cluster/values/grafana-tempo.yaml) --wait --timeout 10m
	$(HELM) upgrade --install keda keda --repo https://kedacore.github.io/charts \
	  --version $(KEDA_VERSION) -n keda --create-namespace \
	  -f deploy/cluster/values/keda.yaml --wait --timeout 5m

.PHONY: stop
stop: ## Stop the minikube cluster (keeps its data)
	@[[ "$(CLUSTER)" == minikube ]] || { echo "kind clusters can't be stopped." >&2; exit 1; }
	$(MINIKUBE) stop

.PHONY: destroy
destroy: ## Delete the "episodic" minikube profile and everything in it (needs CONFIRM=yes)
	@[[ "$(CLUSTER)" == minikube ]] || { echo "This target only handles minikube. For kind, use kind's own delete command." >&2; exit 1; }
	@[[ "$(CONFIRM)" == yes ]] || { echo "This deletes minikube profile $(PROFILE) and all its data. Run: make destroy CONFIRM=yes" >&2; exit 1; }
	$(MINIKUBE) delete

# Refuses to run unless the context is the local cluster's: the right name, and a server on this
# machine (loopback) or minikube's private network.
.PHONY: context-guard
context-guard:
	@cluster=$$(kubectl config view -o jsonpath='{.contexts[?(@.name=="$(CONTEXT)")].context.cluster}'); \
	server=$$(kubectl config view -o jsonpath='{.clusters[?(@.name=="$(CONTEXT)")].cluster.server}'); \
	if [[ "$$cluster" != "$(CONTEXT)" ]]; then \
	  echo "kubectl context \"$(CONTEXT)\" is missing or isn't $(CLUSTER) cluster $(PROFILE). Run: make cluster-up" >&2; \
	  exit 1; \
	fi; \
	local_server='^https://(127\.[0-9.]+|192\.168\.[0-9.]+|localhost):[0-9]+$$'; \
	if [[ ! "$$server" =~ $$local_server ]]; then \
	  echo "kubectl context \"$(CONTEXT)\" points at $$server, which isn't a local cluster. Refusing to run." >&2; \
	  exit 1; \
	fi

# ── Images ─────────────────────────────────────────────────────────────────────────────────

.PHONY: images
images: ## Build the images and load them into the cluster
	@tag=$(TAG); sha=$$(git rev-parse --short HEAD 2>/dev/null || echo uncommitted); \
	for s in $(SERVICES); do \
	  echo "── episodic/$$s:$$tag"; \
	  docker build -q -f deploy/docker/Dockerfile.service --build-arg SERVICE=$$s \
	    --build-arg VERSION=$$tag --build-arg GIT_SHA=$$sha -t episodic/$$s:$$tag . ; \
	done; \
	if [[ "$(WEB)" == true ]]; then \
	  echo "── episodic/web:$$tag"; \
	  docker build -q -f deploy/docker/Dockerfile.web --build-arg VERSION=$$tag -t episodic/web:$$tag . ; \
	fi
	@$(MAKE) load-images

.PHONY: load-images
load-images: context-guard
	@tag=$(TAG); for s in $(SERVICES) $(if $(filter true,$(WEB)),web); do \
	  echo "Loading episodic/$$s:$$tag into $(PROFILE)"; \
	  $(if $(kind_on),kind load docker-image --name $(PROFILE),$(MINIKUBE) image load) episodic/$$s:$$tag; \
	done

# ── Episodic ───────────────────────────────────────────────────────────────────────────────

.PHONY: deploy
deploy: context-guard ## Install or upgrade Episodic on the cluster
	@tag=$(TAG); loaded=$$($(if $(kind_on),docker exec $(PROFILE)-control-plane crictl images -o json,$(MINIKUBE) image ls)); \
	for s in $(SERVICES) $(if $(filter true,$(WEB)),web); do \
	  grep -q "episodic/$$s:$$tag" <<<"$$loaded" || { echo "Image episodic/$$s:$$tag isn't in the cluster. Run: make images" >&2; exit 1; }; \
	done
	$(HELM) upgrade --install $(RELEASE) $(CHART) -n $(NAMESPACE) --create-namespace \
	  --set-string image.tag=$(TAG) --set web.enabled=$(WEB) \
	  $(if $(tempo_on),--set tracing.otlpEndpoint=http://tempo.monitoring:4318) \
	  --wait --timeout 10m $(HELM_ARGS)

.PHONY: ai-secret
ai-secret: context-guard ## Store ANTHROPIC_API_KEY in the cluster for Claude overviews (not on disk or in git)
	@[[ -n "$${ANTHROPIC_API_KEY:-}" ]] || { echo "ANTHROPIC_API_KEY isn't set in this shell." >&2; exit 1; }
	@$(KUBECTL) create namespace $(NAMESPACE) --dry-run=client -o yaml | $(KUBECTL) apply -f - >/dev/null
	@# The key goes through a pipe, never a command-line argument; server-side apply keeps it
	@# out of the last-applied annotation.
	@printf %s "$$ANTHROPIC_API_KEY" | \
	  $(KUBECTL) -n $(NAMESPACE) create secret generic episodic-anthropic --from-file=api-key=/dev/stdin \
	    --dry-run=client -o yaml | \
	  $(KUBECTL) apply --server-side --field-manager=episodic-make -f - >/dev/null
	@if $(KUBECTL) -n $(NAMESPACE) get deployment $(RELEASE)-insight-worker >/dev/null 2>&1; then \
	  $(KUBECTL) -n $(NAMESPACE) rollout restart deployment/$(RELEASE)-insight-worker >/dev/null; \
	  echo "Saved. The insight worker is restarting to use Claude."; \
	else echo "Saved. Claude overviews start once Episodic is deployed."; fi

.PHONY: db-roles
db-roles: context-guard ## Re-apply the per-service database roles to an existing database
	$(KUBECTL) -n $(NAMESPACE) exec statefulset/$(RELEASE)-postgres -c postgres -- \
	  sh /docker-entrypoint-initdb.d/10-roles.sh

.PHONY: smoke
smoke: context-guard ## Run the Helm smoke test against the deployed release
	$(HELM) test $(RELEASE) -n $(NAMESPACE) --logs --timeout 3m

.PHONY: verify
verify: context-guard ## Check the running cluster end to end (seeds a little demo data)
	CLUSTER=$(CLUSTER) KUBE_CONTEXT=$(CONTEXT) NAMESPACE=$(NAMESPACE) RELEASE=$(RELEASE) node scripts/cluster-check.ts

# The Envoy Service that Envoy Gateway created for this release's Gateway.
ENVOY_SERVICE = $(KUBECTL) -n envoy-gateway-system get svc -o name \
  -l gateway.envoyproxy.io/owning-gateway-name=$(RELEASE),gateway.envoyproxy.io/owning-gateway-namespace=$(NAMESPACE)
NO_ENVOY = { echo "No Envoy proxy for Gateway $(NAMESPACE)/$(RELEASE) yet. Run: make deploy" >&2; exit 1; }

.PHONY: open
open: context-guard ## Serve Episodic at http://localhost:8080 (port-forwards the Gateway)
	@svc=$$($(ENVOY_SERVICE)); [[ -n "$$svc" ]] || $(NO_ENVOY); \
	echo "Episodic: http://localhost:$(APP_PORT)  (Ctrl-C stops)"; \
	$(KUBECTL) -n envoy-gateway-system port-forward $$svc $(APP_PORT):80

# A port of its own, so `make open` can keep running; the Origin header is the one the gateway
# allows for http://localhost:$(APP_PORT).
SEED_PORT ?= 18080
.PHONY: seed
seed: context-guard ## Add demo users, ~40 shows and episode discussions (safe to re-run)
	@svc=$$($(ENVOY_SERVICE)); [[ -n "$$svc" ]] || $(NO_ENVOY); \
	$(KUBECTL) -n envoy-gateway-system port-forward $$svc $(SEED_PORT):80 >/dev/null 2>&1 & pf=$$!; \
	trap 'kill $$pf 2>/dev/null' EXIT; \
	curl -s -o /dev/null --max-time 3 --retry 20 --retry-delay 1 --retry-all-errors \
	  http://localhost:$(SEED_PORT)/api/v1/session; \
	SEED_API_URL=http://localhost:$(SEED_PORT)/api SEED_ORIGIN=http://localhost:$(APP_PORT) node scripts/seed.ts

.PHONY: grafana
grafana: context-guard ## Serve Grafana at http://localhost:3002 (anyone can view)
	@echo "Grafana: http://localhost:$(GRAFANA_PORT)  (Ctrl-C stops)"
	@echo "Admin password: kubectl --context $(CONTEXT) -n monitoring get secret kube-prometheus-stack-grafana -o jsonpath='{.data.admin-password}' | base64 -d"
	@$(KUBECTL) -n monitoring port-forward svc/kube-prometheus-stack-grafana $(GRAFANA_PORT):80

.PHONY: prometheus
prometheus: context-guard ## Serve Prometheus at http://localhost:9092
	@echo "Prometheus: http://localhost:$(PROMETHEUS_PORT)  (Ctrl-C stops)"
	@$(KUBECTL) -n monitoring port-forward svc/kube-prometheus-stack-prometheus $(PROMETHEUS_PORT):9090

.PHONY: status
status: context-guard ## Show Episodic's pods, autoscalers and the add-ons' health
	@$(KUBECTL) -n $(NAMESPACE) get pods,hpa -o wide
	@if $(KUBECTL) api-resources --api-group=keda.sh -o name | grep scaledobjects >/dev/null; then \
	  $(KUBECTL) -n $(NAMESPACE) get scaledobjects; fi
	@echo; for ns in envoy-gateway-system monitoring keda; do \
	  printf '%-22s ' "$$ns"; \
	  $(KUBECTL) -n $$ns get pods --no-headers 2>/dev/null | awk '{ split($$2, r, "/"); if (r[1] == r[2] && $$3 == "Running") ok++; n++ } END { printf "%d/%d pods ready\n", ok, n }'; \
	done

.PHONY: undeploy
undeploy: context-guard ## Uninstall Episodic (keeps the database volume)
	$(HELM) uninstall $(RELEASE) -n $(NAMESPACE) --wait

# ── Checks that need no cluster ────────────────────────────────────────────────────────────

.PHONY: chart-check
chart-check: ## Lint the chart and validate its objects against Kubernetes and CRD schemas
	helm lint $(CHART)
	helm template $(RELEASE) $(CHART) -n $(NAMESPACE) $(CHART_APIS) \
	  | docker run --rm -i $(KUBECONFORM_IMAGE) -strict -summary \
	      -schema-location default -schema-location '$(CRD_SCHEMAS)' -

.PHONY: check
check: ## Typecheck, lint, test, and validate metrics, alerts and the chart
	pnpm typecheck
	pnpm lint
	pnpm test
	pnpm monitoring:check
	pnpm monitoring:test
	@$(MAKE) chart-check
