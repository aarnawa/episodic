/**
 * `pnpm bench`: builds the benchmark stack, fills it, runs every load test, measures the server
 * side from Prometheus, and writes docs/benchmarks/latest.json and docs/BENCHMARKS.md.
 *
 *   --reuse         use the stack and data from the last run (much faster while developing)
 *   --no-build      start with fresh data, but use the images that are already built
 *   --keep          leave the stack running afterwards
 *   --only=a,b      run only these parts (the report keeps the last result for the others)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { arch, cpus, loadavg, release, totalmem } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createDataset, type DatasetSize } from './dataset.ts';
import { measure, type Measured, type Window } from './prometheus.ts';
import { writeReport } from './report.ts';
import { K6_IMAGE, PROJECT, RESULTS, ROOT, SCRAPE_SECONDS, down, k6, k6Summary, nodeInNetwork, run, setCache, up } from './stack.ts';
import type { Results, Section, Trend } from './types.ts';

const flag = (name: string) => process.argv.includes(`--${name}`);
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',');
const wanted = (part: string) => !only || only.includes(part);
const LATEST = join(ROOT, 'docs/benchmarks/latest.json');

const trend = (name: string, metric: string): Trend => {
  const v = k6Summary(name).metrics[metric]?.values;
  if (!v) throw new Error(`${name} has no ${metric}`);
  const n = (key: string) => Math.round((v[key] ?? 0) * 10) / 10;
  return { p50: n('med'), p95: n('p(95)'), p99: n('p(99)'), max: n('max'), count: v.count ?? 0 };
};
const value = (name: string, metric: string, stat: string) => k6Summary(name).metrics[metric]?.values[stat] ?? 0;

const load = () => Math.round((loadavg()[0]! / cpus().length) * 100) / 100;
/** A busy machine makes every number worse, so wait for it to calm down, within reason. */
async function quiet(): Promise<number> {
  for (let waited = 0; waited < 300 && load() > 0.6; waited += 10) {
    if (waited === 0) console.log(`The machine is busy (load ${load()} per core). Waiting for it to calm down…`);
    await sleep(10_000);
  }
  return load();
}

interface Timed {
  window: Window;
  passed: boolean;
  hostLoad: number;
}
/** Runs one load test and returns when it ran and whether its own thresholds passed. */
async function timed(script: string, env: Record<string, string> = {}): Promise<Timed> {
  // A gap between tests keeps each one's numbers out of the next one's window.
  await sleep((SCRAPE_SECONDS + 5) * 1000);
  const hostLoad = await quiet();
  const start = Date.now() / 1000;
  const passed = await k6(script, env);
  const end = Date.now() / 1000;
  await sleep((SCRAPE_SECONDS + 1) * 1000);
  return { window: { start, end }, passed, hostLoad };
}

function section(part: Omit<Timed, 'window'>, body: Omit<Section, 'passed' | 'at' | 'hostLoad'>): Section {
  return { at: new Date().toISOString(), passed: part.passed, hostLoad: part.hostLoad, ...body };
}

async function environment(): Promise<Results['environment']> {
  const docker = JSON.parse(await run('docker', ['info', '--format', '{"cpus":{{.NCPU}},"memory":{{.MemTotal}},"version":"{{.ServerVersion}}"}'])) as {
    cpus: number; memory: number; version: string;
  };
  return {
    machine: cpus()[0]?.model ?? 'unknown',
    cores: cpus().length,
    memoryGiB: Math.round(totalmem() / 2 ** 30),
    os: `${process.platform} ${release()} ${arch()}`,
    docker: { version: docker.version, cpus: docker.cpus, memoryGiB: Math.round((docker.memory / 2 ** 30) * 10) / 10 },
    commit: await run('git', ['rev-parse', '--short', 'HEAD']).catch(() => 'uncommitted'),
    contentHash: await run('scripts/image-tag.sh', []),
    k6: K6_IMAGE,
  };
}

/** The limits the containers really run under, read back from Docker rather than from a file. */
async function limits(): Promise<Results['limits']> {
  const ids = (await run('docker', ['ps', '-q', '--filter', `label=com.docker.compose.project=${PROJECT}`])).split('\n').filter(Boolean);
  const all = JSON.parse(await run('docker', ['inspect', ...ids])) as {
    Config: { Labels: Record<string, string> };
    HostConfig: { NanoCpus: number; Memory: number };
  }[];
  return all
    .map((c) => ({
      name: c.Config.Labels['com.docker.compose.service'] ?? '?',
      cpus: c.HostConfig.NanoCpus / 1e9,
      memoryMiB: c.HostConfig.Memory / 2 ** 20,
    }))
    .filter((c) => c.memoryMiB > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
}

const SERVER: (keyof Measured)[] = [
  'readP50', 'readP95', 'readUnder300ms', 'available', 'degradedParts', 'cacheHitRatio', 'dbP95', 'dbQueries',
  'gatewayCpu', 'gatewayMemory',
];

async function browse(): Promise<Section> {
  const t = await timed('browse');
  const pages = ['home page', 'show page', 'episode page', 'thread posts', 'profile page', 'search'];
  return section(t, {
    client: {
      all: trend('browse', 'http_req_duration{kind:read}'),
      ...Object.fromEntries(pages.map((p) => [p, trend('browse', `http_req_duration{name:${p}}`)])),
    },
    numbers: {
      requestsPerSecond: value('browse', 'http_reqs', 'rate'),
      failedRate: value('browse', 'http_req_failed', 'rate'),
      dropped: value('browse', 'dropped_iterations', 'count'),
    },
    server: await measure(SERVER, t.window),
  });
}

async function capacity(): Promise<Section> {
  const steps = process.env.STEPS ?? '100,200,300,400,500,600,800';
  const t = await timed('capacity', { STEPS: steps });
  return section(t, {
    steps: steps.split(',').map((s) => {
      const tag = `{scenario:at_${s}}`;
      return {
        pageViewsPerSecond: Number(s),
        requestsPerSecond: value('capacity', `http_reqs${tag}`, 'count') / 20,
        latency: trend('capacity', `http_req_duration${tag}`),
        failedRate: value('capacity', `http_req_failed${tag}`, 'rate'),
        dropped: value('capacity', `dropped_iterations${tag}`, 'count'),
      };
    }),
    server: await measure(['gatewayPeakCpu', 'gatewayMemory'], t.window),
  });
}

async function spike(): Promise<Section> {
  const t = await timed('spike');
  return section(t, {
    client: Object.fromEntries(['before', 'peak', 'after'].map((p) => [p, trend('spike', `http_req_duration{phase:${p}}`)])),
    numbers: {
      failedRate: value('spike', 'http_req_failed', 'rate'),
      peakFailedRate: value('spike', 'http_req_failed{phase:peak}', 'rate'),
      dropped: value('spike', 'dropped_iterations', 'count'),
    },
    server: await measure(['available', 'degradedParts', 'gatewayCpu', 'gatewayMemory'], t.window),
  });
}

async function live(): Promise<Section> {
  const dataset = JSON.parse(readFileSync(join(RESULTS, 'dataset.json'), 'utf8')) as { episodes: { threadId: string }[] };
  const threads = dataset.episodes.slice(0, 5).map((e) => e.threadId).join(',');
  // The streams open first and stay open past the last post.
  await quiet();
  const listening = nodeInNetwork('listeners.ts', { THREADS: threads, LISTENERS: '200', SECONDS: '85' });
  const t = await timed('live');
  const streams = JSON.parse(await listening) as NonNullable<Section['streams']>;
  const server = await measure(['sseP95', 'sseUnder1s', 'sseMessages', 'eventLagP95', 'eventFailures'], t.window);
  return section(
    { hostLoad: t.hostLoad, passed: t.passed && streams.dropped === 0 && (streams.underOneSecond ?? 0) >= 0.95 },
    {
      client: { 'create post': trend('live', 'http_req_duration{name:create post}'), vote: trend('live', 'http_req_duration{name:vote}') },
      numbers: { failedRate: value('live', 'http_req_failed', 'rate') },
      streams,
      server,
    },
  );
}

/** On, off, off, on: drift over time (warming up, throttling) then affects both sides alike. */
async function cache(): Promise<Section> {
  const arms: NonNullable<Section['arms']> = [];
  let passed = true;
  let hostLoad = 0;
  for (const [i, on] of [true, false, false, true].entries()) {
    await setCache(on);
    const name = `cache-${i + 1}-${on ? 'on' : 'off'}`;
    // Ten seconds first, so neither side is measured cold.
    await k6('cache', { NAME: `${name}-warmup`, DURATION: '10s' });
    const t = await timed('cache', { NAME: name });
    passed &&= t.passed;
    hostLoad = Math.max(hostLoad, t.hostLoad);
    arms.push({
      arm: on ? 'on' : 'off',
      latency: trend(name, 'http_req_duration'),
      requests: value(name, 'http_reqs', 'count'),
      server: await measure(['cacheHitRatio', 'catalogDbQueries', 'catalogDbSeconds', 'catalogCpu'], t.window),
    });
  }
  return section({ passed, hostLoad }, { arms });
}

async function aggregation(): Promise<Section> {
  const { users } = JSON.parse(readFileSync(join(RESULTS, 'dataset.json'), 'utf8')) as { users: { id: string }[] };
  const arms: NonNullable<Section['arms']> = [];
  let passed = true;
  let hostLoad = 0;
  for (const rtt of ['0', '50']) {
    const name = `aggregation-${rtt}`;
    const t = await timed('aggregation', { NAME: name, RTT_MS: rtt, USER_ID: users[0]!.id });
    passed &&= t.passed;
    hostLoad = Math.max(hostLoad, t.hostLoad);
    for (const arm of ['one_call', 'separate'] as const) {
      arms.push({
        arm, rttMs: Number(rtt),
        latency: trend(name, `page_${arm}`),
        bytes: Math.round(value(name, `bytes_${arm}`, 'avg')),
        callsPerPage: value(name, `calls_${arm}`, 'count') / trend(name, `page_${arm}`).count,
      });
    }
  }
  return section({ passed, hostLoad }, { arms });
}

async function pages(): Promise<Section> {
  const t = await timed('pages');
  return section(t, {
    client: Object.fromEntries(['home', 'show', 'episode'].map((p) => [p, trend('pages', `http_req_waiting{name:${p}}`)])),
    numbers: { requestsPerSecond: value('pages', 'http_reqs', 'rate'), failedRate: value('pages', 'http_req_failed', 'rate') },
  });
}

const PARTS: Record<string, () => Promise<Section>> = { browse, capacity, spike, live, cache, aggregation, pages };

async function main() {
  const previous = existsSync(LATEST) ? (JSON.parse(readFileSync(LATEST, 'utf8')) as Results) : null;
  let dataset: DatasetSize;
  if (flag('reuse')) {
    await up({ build: false });
    dataset = (JSON.parse(readFileSync(join(RESULTS, 'dataset.json'), 'utf8')) as { size: DatasetSize }).size;
  } else {
    await down();
    await up({ build: !flag('no-build') });
    await quiet();
    dataset = await createDataset();
    console.log('\nLetting background work (AI overviews, events) settle…');
    await sleep(60_000);
  }

  const results: Results = {
    environment: await environment(),
    limits: await limits(),
    dataset,
    sections: { ...previous?.sections },
  };
  const broken: string[] = [];
  for (const [name, part] of Object.entries(PARTS)) {
    if (!wanted(name)) continue;
    console.log(`\n── ${name} ──`);
    try {
      results.sections[name] = await part();
    } catch (err) {
      broken.push(name);
      console.error(`${name} did not finish: ${(err as Error).message}`);
    }
  }
  mkdirSync(join(ROOT, 'docs/benchmarks'), { recursive: true });
  writeFileSync(LATEST, `${JSON.stringify(results, null, 2)}\n`);
  writeReport();
  if (!flag('keep') && !flag('reuse')) await down();

  const failed = Object.entries(results.sections).filter(([, s]) => !s?.passed).map(([n]) => n);
  console.log(`\nWrote docs/BENCHMARKS.md. ${failed.length ? `Missed their targets: ${failed.join(', ')}.` : 'Every target was met.'}`);
  if (broken.length) console.error(`Did not finish: ${broken.join(', ')}.`);
  process.exitCode = failed.length || broken.length ? 1 : 0;
}

await main();
