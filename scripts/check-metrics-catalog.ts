/**
 * Keeps metrics, the catalog, alert rules and dashboards in agreement.
 *
 *   node scripts/check-metrics-catalog.ts
 *
 * 1. Drift: loads every service module, so each metric registers, and compares names,
 *    types and label names with deploy/monitoring/metrics-catalog.yaml, both ways.
 * 2. References: every PromQL expression in deploy/monitoring/rules and dashboards uses
 *    only catalogued metrics (or recording rules / declared external metrics), only
 *    declared labels, and only allowed values for exact matchers.
 * 3. Bucket edges: every `le="X"` threshold (the SLO lines) is a real bucket boundary of
 *    that histogram, so an SLO can't silently start measuring something else. Whole numbers
 *    must be written "1.0": Prometheus 3 stores them that way, so le="1" matches nothing.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { registry } from '../packages/service-kit/src/metrics.ts';
import { labelProblem, loadMetricsCatalog, resolveSeries } from '../packages/testkit/src/metrics-catalog.ts';
import { loadSlos } from './monitoring/slos.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const problems: string[] = [];
const fail = (msg: string) => problems.push(msg);

// ---------- 1. drift ----------

/** Entry points with side effects at import time (they connect and listen). */
const SKIP = new Set(['main.ts', 'worker.ts', 'migrate.ts', 'tracing.ts']);
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return name.endsWith('.ts') && !name.endsWith('.d.ts') && !SKIP.has(name) ? [path] : [];
  });
}
const dirs = [
  join(root, 'packages/service-kit/src'),
  join(root, 'packages/events/src'),
  ...readdirSync(join(root, 'services'), { withFileTypes: true })
    .filter((s) => s.isDirectory())
    .map((s) => join(root, 'services', s.name, 'src')),
];
for (const file of dirs.flatMap(sourceFiles)) await import(pathToFileURL(file).href);

const catalog = loadMetricsCatalog();
const code = new Map<string, { type: string; labels: string[]; buckets?: number[] }>();
/** The parts of a prom-client metric object this check reads. */
interface RegisteredMetric {
  name: string;
  labelNames?: string[];
  upperBounds?: number[];
  get(): Promise<{ type: string }>;
}
for (const metric of registry.getMetricsAsArray() as unknown as RegisteredMetric[]) {
  const { type } = await metric.get();
  code.set(metric.name, { type, labels: [...(metric.labelNames ?? [])].sort(), buckets: metric.upperBounds });
}

for (const [name, def] of code) {
  const spec = catalog.metrics.find((m) => m.name === name);
  if (!spec) {
    fail(`${name}: defined in code but missing from the catalog`);
    continue;
  }
  if (spec.type !== def.type) fail(`${name}: catalog says ${spec.type}, code says ${def.type}`);
  const declared = Object.keys(spec.labels ?? {}).sort();
  if (declared.join() !== def.labels.join()) fail(`${name}: catalog labels [${declared}] but code labels [${def.labels}]`);
}
for (const spec of catalog.metrics) {
  if (!code.has(spec.name)) fail(`${spec.name}: in the catalog but no code defines it`);
}

const sloIds = new Set(loadSlos(join(root, 'deploy/monitoring/slos.yaml')).slos.map((s) => s.id));
for (const spec of catalog.metrics) {
  for (const id of spec.slos ?? []) if (!sloIds.has(id)) fail(`${spec.name}: refers to unknown SLO ${id}`);
}

// ---------- 2 & 3. references ----------

interface Expr {
  where: string;
  expr: string;
}
const exprs: Expr[] = [];
const records = new Set<string>();
const monitoring = join(root, 'deploy/monitoring');

for (const name of readdirSync(join(monitoring, 'rules')).filter((f) => f.endsWith('.yaml'))) {
  const doc = parse(readFileSync(join(monitoring, 'rules', name), 'utf8')) as { groups: { rules: { record?: string; alert?: string; expr: string }[] }[] };
  for (const group of doc.groups) {
    for (const rule of group.rules) {
      if (rule.record) records.add(rule.record);
      exprs.push({ where: `rules/${name} ${rule.record ?? rule.alert}`, expr: rule.expr });
    }
  }
}
const walk = (node: unknown, where: string): void => {
  if (Array.isArray(node)) node.forEach((n) => walk(n, where));
  else if (node && typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    const title = typeof obj.title === 'string' ? `${where} › ${obj.title}` : where;
    if (typeof obj.expr === 'string') exprs.push({ where, expr: obj.expr });
    for (const value of Object.values(obj)) walk(value, title);
  }
};
for (const name of readdirSync(join(monitoring, 'dashboards')).filter((f) => f.endsWith('.json'))) {
  walk(JSON.parse(readFileSync(join(monitoring, 'dashboards', name), 'utf8')), `dashboards/${name}`);
}

const KEYWORDS = new Set(['by', 'without', 'on', 'ignoring', 'group_left', 'group_right', 'and', 'or', 'unless', 'bool', 'offset', 'inf', 'nan']);
const TOKENS = /\d+(?:\.\d+)?(?:e[+-]?\d+)?[smhdwy]*|[A-Za-z_:][A-Za-z0-9_:]*/gi;
const STRINGS = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g;

/** Metric names an expression selects (function names, keywords and labels are skipped). */
export function metricNames(expr: string): string[] {
  const s = expr
    .replace(STRINGS, '""')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(by|without|on|ignoring|group_left|group_right)\s*\([^)]*\)/g, ' ');
  const names: string[] = [];
  for (const m of s.matchAll(TOKENS)) {
    const token = m[0];
    if (/^\d/.test(token) || KEYWORDS.has(token.toLowerCase())) continue;
    if (s.slice(m.index + token.length).trimStart().startsWith('(')) continue;
    names.push(token);
  }
  return names;
}

const external = new Set(catalog.external);
const EXTERNAL_LABELS = new Set(['job', 'instance', 'namespace', 'pod', 'container', 'deployment', 'alertname', 'alertstate', 'severity', 'slo']);
const known = (name: string) => external.has(name) || records.has(name) || resolveSeries(catalog, name) !== null;

for (const { where, expr } of exprs) {
  for (const name of metricNames(expr)) {
    if (!known(name)) fail(`${where}: uses ${name}, which is not in the catalog, a recording rule, or an external metric`);
  }
  for (const sel of expr.matchAll(/([A-Za-z_:][A-Za-z0-9_:]*)\s*\{([^}]*)\}/g)) {
    const [, name, body] = sel as unknown as [string, string, string];
    const resolved = resolveSeries(catalog, name);
    for (const matcher of body.matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*(=~|!~|!=|=)\s*"((?:[^"\\]|\\.)*)"/g)) {
      const [, label, op, value] = matcher as unknown as [string, string, string, string];
      if (!resolved) {
        if (records.has(name) && label !== 'slo') fail(`${where}: recording rule ${name} has no label ${label}`);
        if (external.has(name) && !EXTERNAL_LABELS.has(label) && label !== 'le') fail(`${where}: unexpected label ${label} on ${name}`);
        continue;
      }
      if (label === 'le') {
        if (!resolved.bucket) fail(`${where}: le on ${name}, which is not a _bucket series`);
        const buckets = code.get(resolved.spec.name)?.buckets ?? [];
        if (op === '=' && /^\d+$/.test(value)) fail(`${where}: ${name}{le="${value}"} matches nothing in Prometheus 3; write le="${value}.0"`);
        if (op === '=' && value !== '+Inf' && !buckets.includes(Number(value))) {
          fail(`${where}: ${name}{le="${value}"} is not a bucket edge of ${resolved.spec.name} [${buckets.join(', ')}]`);
        }
        continue;
      }
      const spec = catalog.default_labels[label] ?? resolved.spec.labels?.[label];
      if (!spec) {
        fail(`${where}: ${resolved.spec.name} has no label ${label}`);
        continue;
      }
      // Exact values, and plain alternations like "a|b", must be allowed values.
      const literals = op === '=' || op === '!=' ? [value] : /^[\w.:/\-[\]]+(\|[\w.:/\-[\]]+)*$/.test(value) ? value.split('|') : [];
      for (const literal of literals) {
        if (literal === '') continue;
        const problem = labelProblem(spec, literal);
        if (problem) fail(`${where}: ${resolved.spec.name}{${label}${op}"${literal}"}: ${problem}`);
      }
    }
  }
}

// ---------- runbooks ----------

const runbooks = readFileSync(join(root, 'docs/RUNBOOKS.md'), 'utf8');
for (const name of readdirSync(join(monitoring, 'rules')).filter((f) => f.endsWith('.yaml'))) {
  const doc = parse(readFileSync(join(monitoring, 'rules', name), 'utf8')) as {
    groups: { rules: { alert?: string; annotations?: Record<string, string> }[] }[];
  };
  for (const rule of doc.groups.flatMap((g) => g.rules).filter((r) => r.alert)) {
    const url = rule.annotations?.runbook_url;
    const anchor = url?.split('#')[1];
    if (!url?.startsWith('docs/RUNBOOKS.md#') || !anchor) fail(`rules/${name} ${rule.alert}: needs a runbook_url of docs/RUNBOOKS.md#<anchor>`);
    else if (!runbooks.includes(`id="${anchor}"`)) fail(`rules/${name} ${rule.alert}: docs/RUNBOOKS.md has no section ${anchor}`);
  }
}

// ---------- report ----------

const rel = (p: string) => relative(root, p);
if (problems.length) {
  console.error(`metrics check failed (${problems.length}):\n${problems.map((p) => `  ✗ ${p}`).join('\n')}`);
  process.exit(1);
}
console.log(
  `metrics check passed: ${code.size} metrics match ${rel(join(monitoring, 'metrics-catalog.yaml'))}; ` +
    `${exprs.length} PromQL expressions (${records.size} recording rules) reference only catalogued series and labels. ` +
    `[${basename(import.meta.filename)}]`,
);
