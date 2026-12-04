/**
 * The benchmark stack: the production images in their own Docker Compose project. Every command
 * names that project, so your dev containers and volumes are never touched.
 */
import { execFile, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const RESULTS = join(ROOT, 'bench/results');
export const PROJECT = 'episodic-bench';
export const NETWORK = `${PROJECT}_default`;
export const API = 'http://localhost:14000';
export const PROMETHEUS = 'http://localhost:19091';
export const K6_IMAGE = 'grafana/k6:2.4.0';
/** The throwaway stack's own signing secret; nothing else uses it. */
const JWT_SECRET = 'episodic-bench-internal-secret-0123456789';
export const SCRAPE_SECONDS = 5;

const exec = promisify(execFile);
// Unset rather than emptied: the services reject an empty key, and a benchmark must never spend money.
delete process.env.ANTHROPIC_API_KEY;
export const run = async (cmd: string, args: string[], env: Record<string, string> = {}) =>
  (await exec(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, maxBuffer: 32 * 1024 * 1024 })).stdout.trim();

/** Runs a command with its output on screen. */
export function show(cmd: string, args: string[], env: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

const COMPOSE = [
  'compose', '-p', PROJECT,
  '-f', 'deploy/compose/docker-compose.yml',
  '-f', 'bench/compose.bench.yml',
  '--profile', 'app',
];
// Grafana and Tempo are in another profile and stay off; no Anthropic key ever reaches the stack.
const composeEnv = (cache = true) => ({
  INTERNAL_JWT_SECRET: JWT_SECRET,
  BENCH_CACHE: String(cache),
  LOG_LEVEL: 'warn',
});

function writePrometheusConfig(): void {
  const config = readFileSync(join(ROOT, 'deploy/monitoring/prometheus/prometheus.yml'), 'utf8');
  writeFileSync(
    join(RESULTS, 'prometheus.yml'),
    config
      .replace('scrape_interval: 15s', `scrape_interval: ${SCRAPE_SECONDS}s`)
      .replace('environment: compose', 'environment: bench'),
  );
}

export async function up(opts: { build: boolean }): Promise<void> {
  mkdirSync(RESULTS, { recursive: true });
  writePrometheusConfig();
  const args = [...COMPOSE, 'up', '-d', '--wait', '--wait-timeout', '300', ...(opts.build ? ['--build'] : [])];
  if ((await show('docker', args, composeEnv())) !== 0) throw new Error('The benchmark stack did not start.');
}

/** Restart the catalog with its cache on or off, with an empty cache either way. */
export async function setCache(on: boolean): Promise<void> {
  const args = [...COMPOSE, 'up', '-d', '--wait', '--no-deps', 'catalog'];
  if ((await show('docker', args, composeEnv(on))) !== 0) throw new Error('The catalog did not restart.');
  await run('docker', ['exec', `${PROJECT}-redis-1`, 'sh', '-c', "redis-cli --scan --pattern 'cache:catalog-*' | xargs -r redis-cli del"]);
}

/** Remove the stack's containers and its own volumes (the data is regenerated every run). */
export const down = () => show('docker', [...COMPOSE, 'down', '--volumes'], composeEnv());

/** Runs one k6 script inside the stack's network. Returns whether its thresholds passed. */
export async function k6(script: string, env: Record<string, string> = {}): Promise<boolean> {
  const vars = { INTERNAL_JWT_SECRET: JWT_SECRET, ...env };
  const code = await show('docker', [
    'run', '--rm', '--network', NETWORK, '--cpus', '2',
    '--user', `${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0}`,
    '-v', `${join(ROOT, 'bench/k6')}:/k6:ro`,
    '-v', `${RESULTS}:/data:ro`,
    '-v', `${RESULTS}:/out`,
    ...Object.entries(vars).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
    K6_IMAGE, 'run', '--quiet', '--no-usage-report', `/k6/${script}.ts`,
  ]);
  // 99 is k6's "a threshold failed"; anything else non-zero means the run itself broke.
  if (code !== 0 && code !== 99) throw new Error(`k6 ${script} exited with ${code}`);
  return code === 0;
}
export const k6Summary = (name: string): K6Summary =>
  JSON.parse(readFileSync(join(RESULTS, `${name}.json`), 'utf8')) as K6Summary;

export interface K6Summary {
  metrics: Record<
    string,
    { values: Record<string, number>; thresholds?: Record<string, { ok: boolean }> }
  >;
}

/** Runs a Node script from bench/src in the stack's network, on the stack's clock. */
export function nodeInNetwork(script: string, env: Record<string, string>): Promise<string> {
  return run('docker', [
    'run', '--rm', '--network', NETWORK, '--cpus', '1',
    '--entrypoint', '/nodejs/bin/node',
    '-v', `${join(ROOT, 'bench/src', script)}:/app/bench/${script}:ro`,
    '-w', '/app/bench',
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
    'episodic/gateway:compose', script,
  ]);
}
