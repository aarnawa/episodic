/**
 * Turns docs/benchmarks/latest.json into docs/BENCHMARKS.md. Nothing in that page is typed by
 * hand: `pnpm bench:check` (and CI) regenerates it and fails if a number differs.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { QUERIES } from './prometheus.ts';
import { ROOT } from './stack.ts';
import type { Results, Section, Trend } from './types.ts';

const SOURCE = join(ROOT, 'docs/benchmarks/latest.json');
/** Written by `pnpm budgets --write`, separately from the load tests. */
const LIGHTHOUSE = join(ROOT, 'docs/benchmarks/lighthouse.json');
const TARGET = join(ROOT, 'docs/BENCHMARKS.md');

const ms = (n: number | null | undefined) => (n === null || n === undefined ? '–' : `${n >= 100 ? Math.round(n) : Math.round(n * 10) / 10} ms`);
const seconds = (n: number | null | undefined) => (n === null || n === undefined ? '–' : ms(n * 1000));
const pct = (n: number | null | undefined, digits = 1) => (n === null || n === undefined ? '–' : `${(n * 100).toFixed(digits)}%`);
const num = (n: number | null | undefined, digits = 0) =>
  n === null || n === undefined ? '–' : n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const table = (head: string[], rows: string[][]) =>
  [`| ${head.join(' | ')} |`, `|${head.map((_, i) => (i ? '---:' : '---')).join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
const latency = (t: Trend) => [ms(t.p50), ms(t.p95), ms(t.p99)];
const verdict = (s: Section) => (s.passed ? '**Met.**' : '**Missed.**');
const median = (list: number[]) => {
  const s = [...list].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};
const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
/** "62% lower", from b to a. */
const change = (from: number, to: number) => {
  const d = (to - from) / from;
  if (Math.abs(d) < 0.01) return 'about the same';
  // Never round "almost all" up to "all".
  const size = Math.abs(d * 100);
  return `${size > 99 && size < 100 ? size.toFixed(1) : size.toFixed(0)}% ${d < 0 ? 'lower' : 'higher'}`;
};

/** The highest step that kept the SLOs, stopping at the first that didn't. */
export function kneeOf(steps: NonNullable<Section['steps']>) {
  let best: (typeof steps)[number] | null = null;
  for (const s of steps) {
    if (s.latency.p95 >= 300 || s.failedRate >= 0.005 || s.dropped > 0) break;
    best = s;
  }
  return best;
}

function browse(s: Section): string {
  const c = s.client!;
  const v = s.server!;
  return `## Browsing

A steady mix of home, show, episode, profile and search views, 70% signed in, for two minutes.
Target: under 0.5% of requests fail and 95% of reads finish within 300 ms. ${verdict(s)}

${table(
    ['Measured by k6', 'p50', 'p95', 'p99', 'Requests'],
    Object.entries(c).map(([name, t]) => [name === 'all' ? '**All reads**' : name, ...latency(t), num(t.count)]),
  )}

${num(s.numbers!.requestsPerSecond, 1)} requests a second; ${pct(s.numbers!.failedRate, 2)} failed; ${num(s.numbers!.dropped)} page views could not be started on time.

The same two minutes, measured by the app's own metrics in Prometheus:

${table(
    ['Measured by Prometheus', ''],
    [
      ['Reads under 300 ms (the read-latency SLO)', pct(v.readUnder300ms, 2)],
      ['Read p50 / p95', `${seconds(v.readP50)} / ${seconds(v.readP95)}`],
      ['Requests without a server error (the availability SLO)', pct(v.available, 3)],
      ['Page parts that degraded', num(v.degradedParts)],
      ['Catalog cache hits', pct(v.cacheHitRatio)],
      ['Database queries / p95', `${num(v.dbQueries)} / ${seconds(v.dbP95)}`],
      ['Gateway CPU / memory', `${num(v.gatewayCpu, 2)} cores / ${num((v.gatewayMemory ?? 0) / 2 ** 20)} MiB`],
    ],
  )}

Search is the slow one: the first time anyone searches a name, the catalog asks TVmaze over the
internet. The answer is then cached for an hour, so later searches for it take a few milliseconds.

k6's p95 and Prometheus's should be close but not equal: k6 includes the network and reads exact
times, while Prometheus estimates inside a histogram bucket.`;
}

function capacity(s: Section): string {
  const best = kneeOf(s.steps!);
  return `## How much one replica takes

The same browsing at rising rates, 20 seconds each, with **one** replica of every service on one
CPU each. ${best ? `It kept both promises up to **${best.pageViewsPerSecond} page views a second** (${num(best.requestsPerSecond)} requests).` : 'It missed a promise at every step.'}

${table(
    ['Page views/s', 'Requests/s', 'p50', 'p95', 'p99', 'Failed', 'Not started'],
    s.steps!.map((x) => [String(x.pageViewsPerSecond), num(x.requestsPerSecond), ...latency(x.latency), pct(x.failedRate, 2), num(x.dropped)]),
  )}

At its busiest the gateway used ${num(s.server!.gatewayPeakCpu, 2)} of its 1 CPU.${(s.server!.gatewayPeakCpu ?? 0) > 0.8 ? ' It is the first thing to run out, which is why the Helm chart autoscales it.' : ''}`;
}

function spike(s: Section): string {
  return `## A sudden spike

Traffic rises fivefold in ten seconds, holds for 40, then drops, again on one replica of each
service. Target: under 1% of requests fail, p95 under 2 s at the peak, and under 300 ms after. ${verdict(s)}

${table(
    ['Phase', 'p50', 'p95', 'p99', 'Requests'],
    Object.entries(s.client!).map(([name, t]) => [name, ...latency(t), num(t.count)]),
  )}

${pct(s.numbers!.failedRate, 2)} of requests failed overall, ${pct(s.numbers!.peakFailedRate, 2)} at the peak; ${num(s.numbers!.dropped)} page views could not be started on time; ${num(s.server!.degradedParts)} page parts degraded.`;
}

function live(s: Section): string {
  const x = s.streams!;
  const v = s.server!;
  return `## Live updates

${num(x.listeners)} readers hold a thread open while people post 5 times and vote 15 times a second. The delay runs
from the moment a post happens to its arrival at each reader. Target: 95% within one second,
no stream dropped. ${verdict(s)}

${table(
    ['', 'p50', 'p95', 'p99', 'Within 1 s', 'Deliveries'],
    [
      ['Measured by the readers', ms(x.p50), ms(x.p95), ms(x.p99), pct(x.underOneSecond, 2), num(x.received)],
      ['Measured by the gateway (the live-delivery SLO)', '–', seconds(v.sseP95), '–', pct(v.sseUnder1s, 2), num(v.sseMessages)],
    ],
  )}

${num(x.dropped)} streams dropped. Creating a post took ${ms(s.client!['create post']!.p95)} at p95 and voting ${ms(s.client!.vote!.p95)}. Between services, events
arrived within ${seconds(v.eventLagP95)} at p95, and ${num(v.eventFailures)} failed.`;
}

function cache(s: Section): string {
  const of = (arm: string) => s.arms!.filter((a) => a.arm === arm);
  const on = of('on');
  const off = of('off');
  const p = (list: typeof on, k: 'p50' | 'p95') => median(list.map((a) => a.latency[k]));
  const perRequest = (list: typeof on, key: 'catalogDbQueries' | 'catalogDbSeconds') =>
    mean(list.map((a) => (a.server![key] ?? 0) / (a.requests || 1)));
  const cpu = (list: typeof on) => mean(list.map((a) => a.server!.catalogCpu ?? 0));
  const rows: [string, number, number, (n: number) => string][] = [
    ['Page p50', p(off, 'p50'), p(on, 'p50'), ms],
    ['Page p95', p(off, 'p95'), p(on, 'p95'), ms],
    ['Catalog database queries per page', perRequest(off, 'catalogDbQueries'), perRequest(on, 'catalogDbQueries'), (n) => n.toFixed(2)],
    ['Catalog database time per page', perRequest(off, 'catalogDbSeconds') * 1000, perRequest(on, 'catalogDbSeconds') * 1000, ms],
    ['Catalog CPU', cpu(off), cpu(on), (n) => `${n.toFixed(2)} cores`],
  ];
  return `## Does the catalog cache help?

The same signed-out page views at the same rate, with the Redis cache on and off, run in the order
on, off, off, on so that drift affects both alike. Hit ratio while on: ${pct(mean(on.map((a) => a.server!.cacheHitRatio ?? 0)))}.

${table(['', 'Off', 'On', 'With the cache'], rows.map(([name, a, b, f]) => [name, f(a), f(b), change(a, b)]))}

Every run:

${table(
    ['Run', 'Cache', 'p50', 'p95', 'Requests', 'Catalog queries'],
    s.arms!.map((a, i) => [String(i + 1), a.arm, ms(a.latency.p50), ms(a.latency.p95), num(a.requests), num(a.server!.catalogDbQueries)]),
  )}`;
}

function aggregation(s: Section): string {
  const rows = [...new Set(s.arms!.map((a) => a.rttMs!))].map((rtt) => {
    const one = s.arms!.find((a) => a.rttMs === rtt && a.arm === 'one_call')!;
    const many = s.arms!.find((a) => a.rttMs === rtt && a.arm === 'separate')!;
    return [
      rtt ? `${rtt} ms away` : 'On the same network', ms(many.latency.p50), ms(one.latency.p50), ms(many.latency.p95), ms(one.latency.p95),
      change(many.latency.p50, one.latency.p50),
    ];
  });
  const one = s.arms!.find((a) => a.arm === 'one_call')!;
  const many = s.arms!.find((a) => a.arm === 'separate')!;
  return `## Does the gateway's one-call page help?

An episode page as one gateway call, against a browser fetching the same parts itself: ${num(many.callsPerPage)} calls in
two waves. The parts are called directly, with no session check or rate limiting, so this favours
the separate calls. "50 ms away" adds one 50 ms wait before each wave, for both.

${table(['Reader', 'Separate p50', 'One call p50', 'Separate p95', 'One call p95', 'One call, at p50'], rows)}

One call sends ${num(one.bytes! / 1024, 1)} KiB; the separate parts send ${num(many.bytes! / 1024, 1)} KiB.`;
}

function pages(s: Section): string {
  return `## Server-rendered pages

The website's HTML through Next.js, signed out, as time to first byte. Target: p95 under 800 ms. ${verdict(s)}

${table(['Page', 'p50', 'p95', 'p99', 'Requests'], Object.entries(s.client!).map(([name, t]) => [name, ...latency(t), num(t.count)]))}

${num(s.numbers!.requestsPerSecond, 1)} pages a second; ${pct(s.numbers!.failedRate, 2)} failed.`;
}

/** The short answers, in plain words. Every number is computed from the same results as the sections below. */
function glance(r: Results): string {
  const { browse: b, capacity: c, spike: s, live: l, cache: k, aggregation: a } = r.sections;
  const rows: string[][] = [];
  if (b) rows.push(['How fast is normal browsing?', `Half of requests finish within ${ms(b.client!.all!.p50)}, and 95% within ${ms(b.client!.all!.p95)}`]);
  const best = c && kneeOf(c.steps!);
  if (best) rows.push(['How much traffic can one copy of each service take?', `${best.pageViewsPerSecond} page views a second, with 95% of requests still under 300 ms`]);
  if (s) rows.push(['What if traffic suddenly jumps fivefold?', `95% still finish within ${ms(s.client!.peak!.p95)}; ${pct(s.numbers!.failedRate, 2)} fail`]);
  if (l) rows.push(['How soon do readers see a new post?', `95% within ${ms(l.streams!.p95)}, with ${num(l.streams!.listeners)} people watching the thread`]);
  if (k) {
    const of = (arm: string, f: (x: NonNullable<Section['arms']>[number]) => number) => k.arms!.filter((x) => x.arm === arm).map(f);
    const queries = (arm: string) => mean(of(arm, (x) => (x.server!.catalogDbQueries ?? 0) / (x.requests || 1)));
    const p50 = (arm: string) => median(of(arm, (x) => x.latency.p50));
    rows.push(['Does the cache help?', `With it, database queries per page are ${change(queries('off'), queries('on'))}, and page time is ${change(p50('off'), p50('on'))}`]);
  }
  if (a) {
    const p50 = (arm: string, rtt: number) => a.arms!.find((x) => x.arm === arm && x.rttMs === rtt)!.latency.p50;
    const far = Math.max(...a.arms!.map((x) => x.rttMs!));
    rows.push(['Does loading a page in one call help?', `For someone ${far} ms away, page time is ${change(p50('separate', far), p50('one_call', far))}. On the same network it is ${change(p50('separate', 0), p50('one_call', 0))}`]);
  }
  if (existsSync(LIGHTHOUSE)) {
    const { pages: speed } = JSON.parse(readFileSync(LIGHTHOUSE, 'utf8')) as Lighthouse;
    rows.push(['How fast is it on a slow phone?', `The main content shows within ${(Math.max(...Object.values(speed).map((x) => x.lcp!)) / 1000).toFixed(1)} s on every page measured`]);
  }
  const failed = Object.entries(r.sections).filter(([, x]) => !x!.passed).map(([name]) => name);
  return `${failed.length ? `Targets missed: ${failed.join(', ')}.` : 'Every target was met.'}

${table(['Question', 'Answer'], rows).replace('---:', '---')}

In the tables below, **p50** is the middle result, **p95** is the time 95% of requests beat, and
**p99** is the time 99% beat. 1,000 ms is one second.`;
}

const RENDER: Record<string, (s: Section) => string> = { browse, capacity, spike, live, cache, aggregation, pages };

export function render(r: Results): string {
  const e = r.environment;
  const d = r.dataset;
  const used = new Set(Object.values(r.sections).flatMap((s) => [...Object.keys(s?.server ?? {}), ...(s?.arms ?? []).flatMap((a) => Object.keys(a.server ?? {}))]));
  const dates = [...new Set(Object.values(r.sections).map((s) => s!.at.slice(0, 10)))].sort();
  return `<!-- Generated by \`pnpm bench\` from docs/benchmarks/latest.json. Don't edit: \`pnpm bench:check\` fails if it differs. -->

# Benchmarks

Every number here was measured by a script in [\`bench/\`](../bench) and can be measured again:

\`\`\`bash
pnpm bench
\`\`\`

That builds the production images, starts them in their own Docker Compose project, fills them
with a fixed dataset, runs k6, reads Prometheus for the same seconds, and rewrites this page and
[\`benchmarks/latest.json\`](benchmarks/latest.json). It takes about half an hour. Your numbers will differ
with your machine; the comparisons should hold.

## Results at a glance

${glance(r)}

## Setup

${table(
    ['', ''],
    [
      ['Run on', dates.join(', ')],
      ['Machine', `${e.machine}, ${e.cores} cores, ${e.memoryGiB} GiB (${e.os})`],
      ['Docker', `${e.docker.version}, ${e.docker.cpus} CPUs and ${e.docker.memoryGiB} GiB for everything, k6 included`],
      ['Code', `${e.commit === 'uncommitted' ? 'not committed yet' : `commit ${e.commit}`}, image content hash \`${e.contentHash}\``],
      ['Load generator', `\`${e.k6}\`, 2 CPUs, inside the same Docker network`],
      ['Dataset', `${num(d.users)} generated users, ${num(d.shows)} shows, and ${num(d.posts)} posts, ${num(d.votes)} votes and ${num(d.logs)} logs on ${num(d.episodes)} episodes, plus the demo seed`],
      ['Machine load when each test began', `${Object.entries(r.sections).map(([n, x]) => `${n} ${x!.hostLoad}`).join(', ')} (per core; 1 is fully busy)`],
      ['AI', 'the free Preview writer; no Claude calls'],
    ],
  )}

Limits, read back from Docker. Memory matches the Helm chart; there is one replica of everything.

${table(['Container', 'CPUs', 'Memory'], r.limits.map((l) => [l.name, String(l.cpus), `${num(l.memoryMiB)} MiB`]))}

The load generator shares the machine with the app, and there is no real network between them.
So these numbers compare versions of Episodic with each other; they don't predict production.

${Object.keys(RENDER)
    .flatMap((name) => (r.sections[name] ? [RENDER[name]!(r.sections[name])] : []))
    .join('\n\n')}

${pageSpeed()}## The queries behind the numbers

\`$w\` is the length of the test plus one scrape either side.

${Object.entries(QUERIES)
    .filter(([name]) => used.has(name))
    .map(([name, q]) => `- \`${name}\`: \`${q}\``)
    .join('\n')}
`;
}

interface Lighthouse {
  at: string;
  runs: number;
  budgets: Record<string, { max?: number; min?: number; label: string }>;
  pages: Record<string, Record<string, number>>;
}

function pageSpeed(): string {
  if (!existsSync(LIGHTHOUSE)) return '';
  const l = JSON.parse(readFileSync(LIGHTHOUSE, 'utf8')) as Lighthouse;
  const show = (key: string, v: number) => {
    const { max, min } = l.budgets[key]!;
    const ok = (max === undefined || v <= max) && (min === undefined || v >= min);
    return `${num(v, v % 1 ? (v < 0.1 ? 3 : 2) : 0)}${ok ? '' : ' (missed)'}`;
  };
  return `## Page speed for one visitor

Lighthouse, measured ${l.at.slice(0, 10)}: the middle of ${l.runs} runs, in Chrome slowed to a mid-range phone on a
slow connection, signed out. \`E2E_BASE_URL=… pnpm budgets\` fails if any number misses its limit.

${table(
    ['', ...Object.keys(l.pages), 'Limit'],
    Object.entries(l.budgets).map(([key, b]) => [
      b.label,
      ...Object.values(l.pages).map((page) => show(key, page[key]!)),
      b.max === undefined ? `at least ${b.min}` : `at most ${num(b.max, b.max % 1 ? 1 : 0)}`,
    ]),
  )}

`;
}

export function writeReport(): void {
  writeFileSync(TARGET, render(JSON.parse(readFileSync(SOURCE, 'utf8')) as Results));
}

if (process.argv[1] === join(ROOT, 'bench/src/report.ts')) {
  if (process.argv.includes('--check')) {
    const current = existsSync(TARGET) ? readFileSync(TARGET, 'utf8') : '';
    if (current !== render(JSON.parse(readFileSync(SOURCE, 'utf8')) as Results)) {
      console.error('docs/BENCHMARKS.md does not match docs/benchmarks/latest.json. Run: pnpm bench:report');
      process.exit(1);
    }
    console.log('docs/BENCHMARKS.md matches docs/benchmarks/latest.json');
  } else writeReport();
}
