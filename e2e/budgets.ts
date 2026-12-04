/**
 * Page speed budgets: Lighthouse on the pages people land on, three runs each, judged on the
 * middle one, on a mid-range phone with a slow connection (4 times slower processor, 1.5 Mbit/s,
 * 560 ms per request). The browser is really slowed down. Lighthouse's default only estimates it,
 * and guesses far too high for parts that stream in: 3.2 s for a show page measured at 1.6 s.
 *
 *   E2E_BASE_URL=http://localhost:13000 pnpm budgets            # check
 *   E2E_BASE_URL=http://localhost:13000 pnpm budgets --write    # check, and save docs/benchmarks/lighthouse.json
 *
 * Run it against a production build; `next dev` is far slower on purpose. CI passes --no-timing:
 * on a shared machine times say more about the neighbours than the page, so only sizes, layout
 * shift and the scores that don't depend on speed are judged there.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from 'chrome-launcher';
import lighthouse from 'lighthouse';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const RUNS = Number(process.env.RUNS ?? 3);
const PAGES: Record<string, string> = {
  home: '/',
  show: '/shows/breaking-bad?season=5',
  'episode, face down': '/shows/breaking-bad/5/14',
  'episode, face up': '/shows/breaking-bad/5/14?reveal=1',
};

interface Measured {
  performance: number;
  accessibility: number;
  bestPractices: number;
  lcp: number;
  cls: number;
  tbt: number;
  scriptKiB: number;
  totalKiB: number;
}
/** LCP and CLS are Google's "good" limits; TBT stands in for INP, which needs a real person. */
export const BUDGETS: Record<keyof Measured, { max?: number; min?: number; label: string }> = {
  performance: { min: 0.9, label: 'Performance score' },
  accessibility: { min: 1, label: 'Accessibility score' },
  bestPractices: { min: 0.95, label: 'Best practices score' },
  lcp: { max: 2500, label: 'Largest content painted (ms)' },
  cls: { max: 0.1, label: 'Layout shift' },
  tbt: { max: 200, label: 'Main thread blocked (ms)' },
  scriptKiB: { max: 200, label: 'JavaScript (KiB)' },
  totalKiB: { max: 500, label: 'Everything (KiB)' },
};

async function measure(url: string): Promise<Measured> {
  const chrome = await launch({ chromeFlags: ['--headless=new', '--no-sandbox', '--disable-extensions'] });
  try {
    const result = await lighthouse(url, {
      port: chrome.port,
      output: 'json',
      logLevel: 'error',
      throttlingMethod: 'devtools',
      onlyCategories: ['performance', 'accessibility', 'best-practices'],
    });
    const lhr = result!.lhr;
    if (lhr.runtimeError) throw new Error(lhr.runtimeError.message);
    const value = (id: string) => lhr.audits[id]?.numericValue ?? NaN;
    const requests = (lhr.audits['network-requests']?.details as unknown as { items: { resourceType: string; transferSize: number }[] }).items;
    const kib = (type?: string) =>
      Math.round(requests.filter((r) => !type || r.resourceType === type).reduce((n, r) => n + (r.transferSize || 0), 0) / 1024);
    return {
      performance: lhr.categories.performance!.score!,
      accessibility: lhr.categories.accessibility!.score!,
      bestPractices: lhr.categories['best-practices']!.score!,
      lcp: Math.round(value('largest-contentful-paint')),
      cls: Math.round(value('cumulative-layout-shift') * 1000) / 1000,
      tbt: Math.round(value('total-blocking-time')),
      scriptKiB: kib('Script'),
      totalKiB: kib(),
    };
  } finally {
    chrome.kill();
  }
}

const TIMED: (keyof Measured)[] = ['performance', 'lcp', 'tbt'];
const noTiming = process.argv.includes('--no-timing');
const out: Record<string, Measured> = {};
let missed = 0;
for (const [name, path] of Object.entries(PAGES)) {
  const runs: Measured[] = [];
  for (let i = 0; i < RUNS; i++) runs.push(await measure(BASE + path));
  const middle = [...runs].sort((a, b) => a.lcp - b.lcp)[Math.floor(RUNS / 2)]!;
  out[name] = middle;
  console.log(`\n${name} (${path})`);
  for (const [key, b] of Object.entries(BUDGETS) as [keyof Measured, (typeof BUDGETS)[keyof Measured]][]) {
    const v = middle[key];
    const skipped = noTiming && TIMED.includes(key);
    const ok = skipped || ((b.max === undefined || v <= b.max) && (b.min === undefined || v >= b.min));
    if (!ok) missed++;
    console.log(`  ${skipped ? 'skip' : ok ? 'ok  ' : 'MISS'} ${b.label.padEnd(32)} ${v}${b.max !== undefined ? ` (at most ${b.max})` : ` (at least ${b.min})`}`);
  }
}
if (process.argv.includes('--write')) {
  mkdirSync(join(ROOT, 'docs/benchmarks'), { recursive: true });
  writeFileSync(join(ROOT, 'docs/benchmarks/lighthouse.json'), `${JSON.stringify({ at: new Date().toISOString(), runs: RUNS, budgets: BUDGETS, pages: out }, null, 2)}\n`);
}
console.log(missed ? `\n${missed} budgets missed.` : '\nEvery budget was met.');
process.exit(missed ? 1 : 0);
