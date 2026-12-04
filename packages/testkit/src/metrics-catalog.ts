import { eventSchemas } from '@episodic/contracts';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { z } from 'zod';

/** Reads deploy/monitoring/metrics-catalog.yaml and checks exported samples against it. */

const LabelSpec = z.union([
  z.object({ values: z.array(z.string()).min(1), note: z.string().optional() }).strict(),
  z.object({ pattern: z.string(), exclude: z.string().optional(), note: z.string().optional() }).strict(),
  z.object({ from: z.literal('event_types') }).strict(),
]);
export type LabelSpec = z.infer<typeof LabelSpec>;

const MetricSpec = z
  .object({
    name: z.string().regex(/^[a-z_][a-z0-9_]*$/),
    type: z.enum(['counter', 'gauge', 'histogram']),
    unit: z.string().optional(),
    owner: z.string(),
    meaning: z.string().min(10),
    slos: z.array(z.string()).optional(),
    labels: z.record(z.string(), LabelSpec).optional(),
  })
  .strict();
export type MetricSpec = z.infer<typeof MetricSpec>;

export const MetricsCatalog = z
  .object({
    version: z.literal(1),
    default_labels: z.record(z.string(), LabelSpec),
    default_metric_prefixes: z.array(z.string()),
    external: z.array(z.string()),
    shared: z.record(z.string(), z.unknown()).optional(),
    metrics: z.array(MetricSpec).min(1),
  })
  .superRefine((c, ctx) => {
    const seen = new Set<string>();
    for (const m of c.metrics) {
      if (seen.has(m.name)) ctx.addIssue({ code: 'custom', message: `${m.name} is listed twice` });
      seen.add(m.name);
      if (m.type === 'counter' && !m.name.endsWith('_total')) ctx.addIssue({ code: 'custom', message: `${m.name}: counters end in _total` });
      if (m.type !== 'counter' && m.name.endsWith('_total')) ctx.addIssue({ code: 'custom', message: `${m.name}: only counters end in _total` });
    }
  });
export type MetricsCatalog = z.infer<typeof MetricsCatalog>;

export const CATALOG_PATH = fileURLToPath(new URL('../../../deploy/monitoring/metrics-catalog.yaml', import.meta.url));

export function loadMetricsCatalog(path = CATALOG_PATH): MetricsCatalog {
  return MetricsCatalog.parse(parse(readFileSync(path, 'utf8'), { maxAliasCount: 1000 }));
}

const EVENT_TYPES = new Set([...Object.keys(eventSchemas), 'unknown']);

/** Why `value` is not allowed by `spec`, or null when it is. */
export function labelProblem(spec: LabelSpec, value: string): string | null {
  if ('values' in spec) return spec.values.includes(value) ? null : `not one of ${spec.values.join(', ')}`;
  if ('from' in spec) return EVENT_TYPES.has(value) ? null : 'not an event type';
  if (!new RegExp(spec.pattern).test(value)) return `does not match ${spec.pattern}`;
  if (spec.exclude && new RegExp(spec.exclude).test(value)) return `matches the excluded pattern ${spec.exclude}`;
  return null;
}

const HISTOGRAM_SERIES = /_(bucket|sum|count)$/;

/** The catalog entry behind a series name (histograms export _bucket, _sum and _count). */
export function resolveSeries(catalog: MetricsCatalog, name: string): { spec: MetricSpec; bucket: boolean } | null {
  const direct = catalog.metrics.find((m) => m.name === name && m.type !== 'histogram');
  if (direct) return { spec: direct, bucket: false };
  const base = name.replace(HISTOGRAM_SERIES, '');
  if (base === name) return null;
  const hist = catalog.metrics.find((m) => m.name === base && m.type === 'histogram');
  return hist ? { spec: hist, bucket: name.endsWith('_bucket') } : null;
}

export interface Violation {
  metric: string;
  label?: string;
  value?: string;
  problem: string;
}

/** Every exported series must be catalogued, with declared labels and allowed values. */
export function checkSamples(catalog: MetricsCatalog, samples: { name: string; labels: Record<string, string> }[]): Violation[] {
  const found = new Map<string, Violation>();
  const add = (v: Violation) => found.set(`${v.metric}|${v.label}|${v.value}|${v.problem}`, v);
  for (const sample of samples) {
    if (catalog.default_metric_prefixes.some((p) => sample.name.startsWith(p))) continue;
    const resolved = resolveSeries(catalog, sample.name);
    if (!resolved) {
      add({ metric: sample.name, problem: 'is not in the metrics catalog' });
      continue;
    }
    for (const [label, value] of Object.entries(sample.labels)) {
      if (label === 'le' && resolved.bucket) continue;
      const spec = catalog.default_labels[label] ?? resolved.spec.labels?.[label];
      if (!spec) {
        add({ metric: resolved.spec.name, label, problem: 'label is not declared in the catalog' });
        continue;
      }
      const problem = labelProblem(spec, value);
      if (problem) add({ metric: resolved.spec.name, label, value, problem });
    }
  }
  return [...found.values()];
}
