import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';

const Duration = z.string().regex(/^\d+[mhdw]$/, 'a Prometheus duration such as 5m, 1h or 3d');

const Pair = z.object({ long: Duration, short: Duration, burn: z.number().positive() });
const Policy = z.array(z.object({ severity: z.enum(['page', 'ticket']), pairs: z.array(Pair).min(1) })).min(1);

const Sli = z.union([
  z.object({ errors: z.string().includes('{{window}}'), total: z.string().includes('{{window}}') }).strict(),
  z.object({ good: z.string().includes('{{window}}'), total: z.string().includes('{{window}}') }).strict(),
]);

const Slo = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  alert: z.string().regex(/^[A-Z][A-Za-z0-9]+$/),
  name: z.string(),
  objective: z.number().gt(0).lt(1),
  policy: z.string(),
  description: z.string(),
  sli: Sli,
});
export type Slo = z.infer<typeof Slo>;

export const SloFile = z
  .object({ version: z.literal(1), window: Duration, policies: z.record(z.string(), Policy), slos: z.array(Slo).min(1) })
  .superRefine((file, ctx) => {
    const ids = new Set<string>();
    for (const slo of file.slos) {
      if (ids.has(slo.id)) ctx.addIssue({ code: 'custom', message: `duplicate SLO id ${slo.id}` });
      ids.add(slo.id);
      if (!file.policies[slo.policy]) ctx.addIssue({ code: 'custom', message: `${slo.id}: unknown policy ${slo.policy}` });
    }
  });
export type SloFile = z.infer<typeof SloFile>;

export const loadSlos = (path: string): SloFile => SloFile.parse(parse(readFileSync(path, 'utf8')));

const RUNBOOKS = 'docs/RUNBOOKS.md';
const round = (n: number) => Number(n.toPrecision(6));
const UNIT_SECONDS: Record<string, number> = { m: 60, h: 3600, d: 86_400, w: 604_800 };
export const seconds = (d: string) => Number(d.slice(0, -1)) * UNIT_SECONDS[d.slice(-1)]!;
const pct = (n: number) => `${round(n * 100)}%`;
const fill = (expr: string, window: string) => expr.replaceAll('{{window}}', window);
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The error ratio over one window, as PromQL. */
export function errorRatio(slo: Slo, window: string): string {
  const total = fill(slo.sli.total, window);
  return 'errors' in slo.sli ? `(${fill(slo.sli.errors, window)}) / (${total})` : `1 - ((${fill(slo.sli.good, window)}) / (${total}))`;
}

/** Burn-rate pairs a policy can actually trip for this objective (a threshold above 100% never can). */
export function alertablePairs(file: SloFile, slo: Slo) {
  const budget = 1 - slo.objective;
  return file.policies[slo.policy]!.map((p) => ({
    severity: p.severity,
    pairs: p.pairs.map((pair) => ({ ...pair, threshold: round(pair.burn * budget) })).filter((pair) => pair.threshold < 1),
  })).filter((p) => p.pairs.length > 0);
}

export const ALERT_SUFFIX = { page: 'BudgetBurn', ticket: 'BudgetAtRisk' } as const;

/** Prometheus rule groups (recording rules + alerts) for every SLO. */
export function buildSloRules(file: SloFile) {
  const groups = file.slos.map((slo) => {
    const policy = alertablePairs(file, slo);
    if (!policy.length) throw new Error(`${slo.id}: no burn-rate pair in policy "${slo.policy}" can fire for objective ${slo.objective}`);
    const windows = [...new Set(['5m', ...policy.flatMap((p) => p.pairs.flatMap((pair) => [pair.long, pair.short]))])].sort(
      (a, b) => seconds(a) - seconds(b),
    );
    const labels = { slo: slo.id };
    const errorsRate5m =
      'errors' in slo.sli ? fill(slo.sli.errors, '5m') : `(${fill(slo.sli.total, '5m')}) - (${fill(slo.sli.good, '5m')})`;

    const records = [
      ...windows.map((w) => ({ record: `slo:sli_error:ratio_rate${w}`, expr: oneLine(errorRatio(slo, w)), labels })),
      // Absolute rates, so dashboards can take an exact 30-day ratio with sum_over_time.
      { record: 'slo:sli_error:rate5m', expr: oneLine(errorsRate5m), labels },
      { record: 'slo:sli_total:rate5m', expr: oneLine(fill(slo.sli.total, '5m')), labels },
      { record: 'slo:objective:ratio', expr: `vector(${slo.objective})`, labels },
    ];

    const alerts = policy.map(({ severity, pairs }) => ({
      alert: `${slo.alert}${ALERT_SUFFIX[severity]}`,
      expr: pairs
        .map(
          (p) =>
            `(slo:sli_error:ratio_rate${p.long}{slo="${slo.id}"} > ${p.threshold} and slo:sli_error:ratio_rate${p.short}{slo="${slo.id}"} > ${p.threshold})`,
        )
        .join(' or '),
      for: severity === 'page' ? '2m' : '15m',
      labels: { severity, slo: slo.id },
      annotations: {
        summary:
          severity === 'page'
            ? `${slo.name}: the error budget is burning fast (objective ${pct(slo.objective)} over ${file.window}).`
            : `${slo.name}: the error budget is at risk (objective ${pct(slo.objective)} over ${file.window}).`,
        runbook_url: `${RUNBOOKS}#${slo.id}`,
      },
    }));

    return { name: `slo-${slo.id}`, rules: [...records, ...alerts] };
  });
  return { groups };
}
