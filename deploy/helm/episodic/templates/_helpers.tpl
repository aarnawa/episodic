{{/* Resource names: <release>-<component>, e.g. episodic-gateway. */}}
{{- define "episodic.name" -}}
{{- printf "%s-%s" .root.Release.Name .component | trunc 63 | trimSuffix "-" -}}
{{- end }}

{{- define "episodic.labels" -}}
app.kubernetes.io/name: {{ .component }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/component: {{ .component }}
app.kubernetes.io/part-of: episodic
app.kubernetes.io/version: {{ .root.Values.image.tag | quote }}
app.kubernetes.io/managed-by: {{ .root.Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .root.Chart.Name .root.Chart.Version }}
{{- end }}

{{- define "episodic.selector" -}}
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end }}

{{/* Image for a component: the service image for APIs, workers and migrations. */}}
{{- define "episodic.image" -}}
{{- $img := .root.Values.image -}}
{{- $repo := printf "%s/%s" $img.repository .image -}}
{{- if $img.registry }}{{ $repo = printf "%s/%s" $img.registry $repo }}{{ end -}}
{{- printf "%s:%s" $repo $img.tag -}}
{{- end }}

{{- define "episodic.redisUrl" -}}
{{- if .Values.redis.enabled -}}
redis://{{ include "episodic.name" (dict "root" . "component" "redis") }}:6379
{{- else -}}
{{ required "redis.externalUrl is required when redis.enabled=false" .Values.redis.externalUrl }}
{{- end -}}
{{- end }}

{{- define "episodic.postgresHost" -}}
{{- if .Values.postgresql.enabled -}}
{{ include "episodic.name" (dict "root" . "component" "postgres") }}
{{- else -}}
{{ required "postgresql.external.host is required when postgresql.enabled=false" .Values.postgresql.external.host }}
{{- end -}}
{{- end }}

{{- define "episodic.postgresSecret" -}}
{{- if and (not .Values.postgresql.enabled) .Values.postgresql.external.existingSecret -}}
{{ .Values.postgresql.external.existingSecret }}
{{- else -}}
{{ include "episodic.name" (dict "root" . "component" "postgres") }}
{{- end -}}
{{- end }}

{{- define "episodic.podSecurityContext" -}}
runAsNonRoot: true
runAsUser: 65532
runAsGroup: 65532
fsGroup: 65532
seccompProfile: { type: RuntimeDefault }
{{- end }}

{{- define "episodic.containerSecurityContext" -}}
allowPrivilegeEscalation: false
readOnlyRootFilesystem: true
capabilities: { drop: [ALL] }
{{- end }}

{{/* Env every service process gets. Needs: root, service (name), port. */}}
{{- define "episodic.commonEnv" -}}
{{- $root := .root -}}
- name: NODE_ENV
  value: production
- name: HOST
  value: 0.0.0.0
- name: PORT
  value: {{ .port | quote }}
- name: LOG_LEVEL
  value: {{ $root.Values.logLevel | quote }}
- name: SHUTDOWN_DELAY_MS
  value: {{ mul $root.Values.shutdownDelaySeconds 1000 | quote }}
- name: INTERNAL_JWT_SECRET
  valueFrom:
    secretKeyRef: { name: {{ include "episodic.name" (dict "root" $root "component" "internal") }}, key: jwt-secret }
- name: REDIS_URL
  value: {{ include "episodic.redisUrl" $root | quote }}
{{- with $root.Values.tracing.otlpEndpoint }}
- name: OTEL_EXPORTER_OTLP_ENDPOINT
  value: {{ . | quote }}
{{- end }}
{{- end }}

{{/* DATABASE_URL for a service's own role and schema. Needs: root, service. */}}
{{- define "episodic.databaseEnv" -}}
{{- $root := .root -}}
- name: DB_PASSWORD
  valueFrom:
    secretKeyRef: { name: {{ include "episodic.postgresSecret" $root }}, key: {{ printf "%s-password" .service }} }
- name: DATABASE_URL
  value: {{ printf "postgres://%s:$(DB_PASSWORD)@%s:%v/%s" .service (include "episodic.postgresHost" $root) $root.Values.postgresql.external.port $root.Values.postgresql.external.database | quote }}
{{- end }}

{{/* Service-specific env: internal URLs for callers, AI settings, and the values' env map. */}}
{{- define "episodic.serviceEnv" -}}
{{- $root := .root -}}
{{- if or (eq .service "gateway") (eq .service "insight") }}
{{- range $name, $svc := $root.Values.services }}
{{- if ne $name "gateway" }}
- name: {{ printf "%s_URL" (upper $name) }}
  value: {{ printf "http://%s:%v" (include "episodic.name" (dict "root" $root "component" $name)) $svc.port | quote }}
{{- end }}
{{- end }}
{{- end }}
{{- if eq .service "insight" }}
- name: AI_MODEL
  value: {{ $root.Values.ai.model | quote }}
- name: AI_EFFORT
  value: {{ $root.Values.ai.effort | quote }}
- name: AI_FALLBACKS
  value: {{ $root.Values.ai.fallbacks | quote }}
- name: AI_DAILY_BUDGET_USD
  value: {{ $root.Values.ai.dailyBudgetUsd | quote }}
{{- end }}
{{- range $k, $v := (index $root.Values.services .service).env }}
- name: {{ $k }}
  value: {{ $v | quote }}
{{- end }}
{{- end }}

{{- define "episodic.probes" -}}
startupProbe:
  httpGet: { path: /livez, port: {{ .portName }} }
  periodSeconds: 2
  failureThreshold: 30
livenessProbe:
  httpGet: { path: /livez, port: {{ .portName }} }
  periodSeconds: 10
  failureThreshold: 3
readinessProbe:
  httpGet: { path: /readyz, port: {{ .portName }} }
  periodSeconds: 5
  failureThreshold: 2
{{- end }}
