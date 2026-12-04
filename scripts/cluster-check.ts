/**
 * Checks a running Episodic cluster from the outside, the way a user and an operator would:
 *
 *   make verify                # the minikube cluster
 *   make verify CLUSTER=kind   # the kind cluster (what CI does)
 *   pnpm check:app             # only the app itself, on http://localhost:4000 (no cluster)
 *
 * It adds a little demo data and one test user, and briefly scales the discussion service to
 * zero to see how the app copes. Every kubectl call names KUBE_CONTEXT, which has no default.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import type { EpisodePage, OverviewStatus } from '../packages/contracts/src/index.ts';

// With CHECK_API_URL set, only the app is checked and kubectl is never run.
const APP_ONLY = process.env.CHECK_API_URL;
const CONTEXT = process.env.KUBE_CONTEXT ?? '';
if (!APP_ONLY && !CONTEXT) throw new Error("KUBE_CONTEXT isn't set. Run this with: make verify");
const NAMESPACE = process.env.NAMESPACE ?? 'episodic';
const RELEASE = process.env.RELEASE ?? 'episodic';
const PORT = Number(process.env.CHECK_PORT ?? 18081);
const API = APP_ONLY ?? `http://127.0.0.1:${PORT}/api`;
// The browser origin the gateway accepts writes from (see ALLOWED_ORIGINS in the chart).
const ORIGIN = process.env.CHECK_ORIGIN ?? 'http://localhost:8080';

const SCRAPED = [
  'gateway',
  'identity',
  'catalog',
  'journal',
  'discussion',
  'insight',
  'catalog-worker',
  'insight-worker',
];
const DASHBOARDS = ['ai', 'events', 'experience', 'overview', 'slos'].map((d) => `episodic-${d}`);
/** An episode the seed fixtures discuss. */
const EPISODE = { show: 'breaking-bad', season: 5, number: 14 };

// ── Helpers ─────────────────────────────────────────────────────────────────────────────────

function kubectl(args: string[], stdin?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'kubectl',
      ['--context', CONTEXT, ...args],
      { maxBuffer: 32 * 1024 * 1024, timeout: 120_000 },
      (err, stdout, stderr) =>
        err ? reject(new Error(stderr.trim() || err.message)) : resolve(stdout),
    );
    if (stdin !== undefined) child.stdin?.end(stdin);
  });
}
const kubeJson = async <T>(args: string[]) =>
  JSON.parse(await kubectl([...args, '-o', 'json'])) as T;

/** Reads an in-cluster HTTP API through the Kubernetes API server, so no port-forward is needed. */
const proxied = async <T>(service: string, port: number, path: string) =>
  JSON.parse(
    await kubectl([
      'get',
      '--raw',
      `/api/v1/namespaces/monitoring/services/${service}:${port}/proxy${path}`,
    ]),
  ) as T;

/** Repeats `fn` until it stops throwing, or throws its last error when time is up. */
async function eventually<T>(seconds: number, fn: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    try {
      return await fn();
    } catch (err) {
      if (Date.now() > deadline) throw err;
      await sleep(3000);
    }
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

interface Condition {
  type: string;
  status: string;
  reason?: string;
  message?: string;
}
const isTrue = (conditions: Condition[] | undefined, type: string) => {
  const c = conditions?.find((x) => x.type === type);
  assert(c?.status === 'True', `${type} is ${c?.status ?? 'missing'}: ${c?.message ?? ''}`);
};

let cookie = '';
async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(API + path, {
      method,
      headers: {
        accept: 'application/json',
        origin: ORIGIN,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(cookie ? { cookie } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const set = res.headers.getSetCookie();
    if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
    const text = await res.text();
    if (res.status === 429 && attempt <= 8) {
      await sleep((Number(res.headers.get('retry-after')) || 10) * 1000 + 250);
      continue;
    }
    assert(res.ok, `${method} ${path} → ${res.status} ${text.slice(0, 200)}`);
    return (text ? JSON.parse(text) : undefined) as T;
  }
}
const episodePage = () =>
  api<EpisodePage>('GET', `/v1/pages/episode/${EPISODE.show}/${EPISODE.season}/${EPISODE.number}`);

// ── The checks ──────────────────────────────────────────────────────────────────────────────

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
async function check(name: string, fn: () => Promise<string>) {
  const started = Date.now();
  let ok = true;
  let detail: string;
  try {
    detail = await fn();
  } catch (err) {
    ok = false;
    detail = (err as Error).message;
  }
  results.push({ name, ok, detail });
  const took = `${((Date.now() - started) / 1000).toFixed(1)}s`;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name} (${took})\n        ${detail}`);
}

async function workloads() {
  interface Workload {
    kind: string;
    metadata: { name: string };
    spec: { replicas: number };
    status: { readyReplicas?: number };
  }
  const { items } = await kubeJson<{ items: Workload[] }>([
    '-n',
    NAMESPACE,
    'get',
    'deployments,statefulsets',
  ]);
  assert(items.length >= 10, `only ${items.length} workloads found`);
  const bad = items.filter((w) => (w.status.readyReplicas ?? 0) < w.spec.replicas);
  assert(
    bad.length === 0,
    `not ready: ${bad.map((w) => `${w.metadata.name} ${w.status.readyReplicas ?? 0}/${w.spec.replicas}`).join(', ')}`,
  );
  return `${items.length} workloads have every replica ready`;
}

async function routing() {
  const gateway = await kubeJson<{ status: { conditions: Condition[] } }>([
    '-n',
    NAMESPACE,
    'get',
    'gateways.gateway.networking.k8s.io',
    RELEASE,
  ]);
  isTrue(gateway.status.conditions, 'Programmed');
  const route = await kubeJson<{ status: { parents: Array<{ conditions: Condition[] }> } }>([
    '-n',
    NAMESPACE,
    'get',
    'httproutes.gateway.networking.k8s.io',
    RELEASE,
  ]);
  const conditions = route.status.parents[0]?.conditions;
  isTrue(conditions, 'Accepted');
  isTrue(conditions, 'ResolvedRefs');
  await eventually(30, () => api('GET', '/v1/session'));
  return 'the Gateway is programmed and /api reaches the app through Envoy';
}

async function seeded() {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, ['scripts/seed.ts'], {
      stdio: ['ignore', 'inherit', 'inherit'],
      env: { ...process.env, SEED_API_URL: API, SEED_ORIGIN: ORIGIN, SEED_SHOWS: 'discussed' },
    });
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`seed exited with ${code}`)),
    );
  });
  const page = await episodePage();
  assert(page.thread && page.thread.postCount > 0, 'the seeded thread has no posts');
  assert(page.degraded.length === 0, `page is degraded: ${page.degraded.join(', ')}`);
  return `the episode page shows ${page.thread.postCount} posts and nothing is degraded`;
}

async function liveUpdate() {
  const id = randomBytes(5).toString('hex');
  await api('POST', '/v1/auth/register', {
    email: `check-${id}@check.episodic.test`,
    handle: `check_${id}`,
    displayName: 'Cluster Check',
    password: randomBytes(18).toString('base64url'),
  });
  const { thread } = await episodePage();
  assert(thread, 'no thread to post in');

  const stop = new AbortController();
  const stream = await fetch(`${API}/v1/live?threads=${thread.id}`, {
    headers: { accept: 'text/event-stream', origin: ORIGIN, cookie },
    signal: stop.signal,
  });
  assert(stream.ok && stream.body, `live stream → ${stream.status}`);
  const timer = setTimeout(() => stop.abort(), 15_000);
  try {
    const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
    // The stream says hello just before it subscribes, so give it a moment.
    await reader.read();
    await sleep(500);
    const started = Date.now();
    const post = await api<{ id: string }>('POST', `/v1/threads/${thread.id}/posts`, {
      body: `Cluster check ${id}: does this arrive live?`,
    });
    let seen = '';
    while (!seen.includes(post.id)) {
      const { value, done } = await reader.read();
      assert(!done, 'the live stream closed early');
      seen += value;
    }
    return `a new post reached an open page in ${Date.now() - started} ms`;
  } catch (err) {
    if (stop.signal.aborted) throw new Error('no live update arrived in 15s', { cause: err });
    throw err;
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}

async function overview() {
  const status = await eventually(150, async () => {
    const page = await episodePage();
    assert(page.overview?.state === 'ready', `overview is ${page.overview?.state ?? 'missing'}`);
    return page.overview as OverviewStatus;
  });
  const o = status.overview;
  assert(o, 'the overview is ready but empty');
  const ids = [...o.content.praised, ...o.content.criticised].flatMap((p) =>
    p.citations.map((c) => `${c.kind}:${c.postId}`),
  );
  assert(ids.length > 0, 'the overview cites nothing');
  assert(o.citationValidity >= 0.95, `citation validity is ${o.citationValidity}`);
  const unique = [...new Set(ids)];
  const cited = await api<{ posts: unknown[]; reviews: unknown[] }>(
    'GET',
    `/v1/citations?ids=${unique.join(',')}`,
  );
  const found = cited.posts.length + cited.reviews.length;
  assert(found === unique.length, `${unique.length} citations, but only ${found} resolve`);
  return `${o.provider} wrote one from ${o.inputPosts} posts; all ${found} citations resolve`;
}

async function prometheus() {
  interface Sample {
    metric: Record<string, string>;
    value: [number, string];
  }
  const query = async (expr: string) => {
    const res = await proxied<{ data: { result: Sample[] } }>(
      'kube-prometheus-stack-prometheus',
      9090,
      `/api/v1/query?query=${encodeURIComponent(expr)}`,
    );
    return res.data.result;
  };
  return eventually(120, async () => {
    const up = await query('min by (job) (up{job=~"episodic-.*"})');
    const jobs = new Map(up.map((s) => [s.metric.job, s.value[1]]));
    const down = SCRAPED.filter((c) => jobs.get(`episodic-${c}`) !== '1');
    assert(down.length === 0, `not scraped: ${down.join(', ')}`);

    // Counters that the checks above must have moved.
    for (const expr of [
      'sum(discussion_posts_total)',
      'sum(journal_logs_total)',
      'sum(events_consumed_total{outcome="ok"})',
      'sum(ai_requests_total{outcome="success"})',
      'sum(sse_delivery_lag_seconds_count)',
    ]) {
      const value = Number((await query(expr))[0]?.value[1] ?? 0);
      assert(value > 0, `${expr} is ${value}`);
    }

    const { data } = await proxied<{
      data: {
        groups: Array<{
          file: string;
          rules: Array<{ name: string; health: string; lastError?: string }>;
        }>;
      };
    }>('kube-prometheus-stack-prometheus', 9090, '/api/v1/rules');
    const rules = data.groups
      .filter((g) => g.file.includes(`${NAMESPACE}-${RELEASE}-`))
      .flatMap((g) => g.rules);
    assert(rules.length > 0, 'no Episodic rules are loaded');
    const broken = rules.filter((r) => r.health !== 'ok');
    assert(
      broken.length === 0,
      `${broken.length} rules not ok, e.g. ${broken[0]?.name} (${broken[0]?.health}) ${broken[0]?.lastError ?? ''}`,
    );
    return `${SCRAPED.length} targets up, ${rules.length} rules healthy, counters moved`;
  });
}

async function grafana() {
  return eventually(90, async () => {
    const found = await proxied<Array<{ uid: string }>>(
      'kube-prometheus-stack-grafana',
      80,
      '/api/search?type=dash-db&limit=500',
    );
    const uids = new Set(found.map((d) => d.uid));
    const missing = DASHBOARDS.filter((d) => !uids.has(d));
    assert(missing.length === 0, `missing: ${missing.join(', ')}`);
    return `all ${DASHBOARDS.length} dashboards are in Grafana`;
  });
}

async function autoscaling() {
  return eventually(180, async () => {
    const scaled = await kubeJson<{
      items: Array<{ metadata: { name: string }; status: { conditions: Condition[] } }>;
    }>(['-n', NAMESPACE, 'get', 'scaledobjects.keda.sh']);
    assert(scaled.items.length > 0, 'no KEDA ScaledObject');
    for (const s of scaled.items) isTrue(s.status.conditions, 'Ready');
    const hpas = await kubeJson<{
      items: Array<{ metadata: { name: string }; status: { conditions?: Condition[] } }>;
    }>(['-n', NAMESPACE, 'get', 'horizontalpodautoscalers']);
    assert(hpas.items.length >= 3, `only ${hpas.items.length} autoscalers`);
    for (const h of hpas.items) {
      try {
        // True only once the autoscaler has read its metric (for KEDA: the Redis queue length).
        isTrue(h.status.conditions, 'ScalingActive');
      } catch (err) {
        throw new Error(`${h.metadata.name}: ${(err as Error).message}`, { cause: err });
      }
    }
    return `${hpas.items.length} autoscalers can read their metrics`;
  });
}

/**
 * Puts 40 entries on a queue and watches KEDA add workers. It's a spare list that only this check
 * uses, so no real job is faked: the autoscaler is pointed at it and then put back.
 */
async function scaleUp() {
  const name = `${RELEASE}-insight-worker`;
  const list = 'check:queue-pressure';
  const redis = (...args: string[]) =>
    kubectl(['-n', NAMESPACE, 'exec', `statefulset/${RELEASE}-redis`, '--', 'redis-cli', ...args]);
  const scaled = await kubeJson<{
    spec: { maxReplicaCount: number; triggers: Array<{ metadata: { listName: string } }> };
  }>(['-n', NAMESPACE, 'get', 'scaledobjects.keda.sh', name]);
  const original = scaled.spec.triggers[0]?.metadata.listName;
  assert(original === 'bull:insight-overviews:wait', `KEDA watches ${original ?? 'nothing'}`);
  const watchList = (listName: string) =>
    kubectl([
      '-n', NAMESPACE, 'patch', 'scaledobjects.keda.sh', name, '--type=json',
      '-p', JSON.stringify([{ op: 'replace', path: '/spec/triggers/0/metadata/listName', value: listName }]),
    ]);
  const replicas = async () =>
    (await kubeJson<{ spec: { replicas: number } }>(['-n', NAMESPACE, 'get', 'deployment', name])).spec.replicas;

  const before = await replicas();
  try {
    await redis('rpush', list, ...Array.from({ length: 40 }, (_, i) => String(i)));
    await watchList(list);
    const during = await eventually(180, async () => {
      const n = await replicas();
      assert(n > before, `still ${n} worker(s) with 40 jobs waiting`);
      return n;
    });
    return `40 waiting jobs took the worker from ${before} to ${during} pods (limit ${scaled.spec.maxReplicaCount})`;
  } finally {
    await watchList(original).catch(() => undefined);
    await redis('del', list).catch(() => undefined);
  }
}

interface Target {
  name: string;
  host: string;
  port: number;
  open: boolean;
}
/** Runs a one-off pod that tries each TCP target, and returns whether each connected. */
async function probe(name: string, namespace: string, labels: object, targets: Target[]) {
  const deployment = await kubeJson<{
    spec: { template: { spec: { containers: Array<{ image: string }> } } };
  }>(['-n', NAMESPACE, 'get', 'deployment', `${RELEASE}-gateway`]);
  const script = `
    const net = require('node:net');
    const targets = JSON.parse(process.env.TARGETS);
    Promise.all(targets.map((t) => new Promise((done) => {
      const s = net.connect({ host: t.host, port: t.port, timeout: 5000 });
      s.on('connect', () => { s.destroy(); done('open'); });
      s.on('timeout', () => { s.destroy(); done('blocked'); });
      s.on('error', (e) => done(e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN' ? 'dns:' + e.code : 'blocked'));
    }))).then((r) => console.log('RESULT ' + JSON.stringify(r)));`;
  const job = {
    apiVersion: 'batch/v1',
    kind: 'Job',
    metadata: { name: `${name}-${randomBytes(4).toString('hex')}`, namespace },
    spec: {
      backoffLimit: 0,
      // Kubernetes cleans the finished job up by itself.
      ttlSecondsAfterFinished: 120,
      activeDeadlineSeconds: 90,
      template: {
        metadata: { labels },
        spec: {
          restartPolicy: 'Never',
          automountServiceAccountToken: false,
          securityContext: {
            runAsNonRoot: true,
            runAsUser: 65532,
            seccompProfile: { type: 'RuntimeDefault' },
          },
          containers: [
            {
              name: 'probe',
              image: deployment.spec.template.spec.containers[0]!.image,
              imagePullPolicy: 'IfNotPresent',
              command: ['/nodejs/bin/node', '-e', script],
              env: [{ name: 'TARGETS', value: JSON.stringify(targets) }],
              securityContext: {
                allowPrivilegeEscalation: false,
                readOnlyRootFilesystem: true,
                capabilities: { drop: ['ALL'] },
              },
            },
          ],
        },
      },
    },
  };
  await kubectl(['create', '-f', '-'], JSON.stringify(job));
  const line = await eventually(80, async () => {
    const logs = await kubectl(['-n', namespace, 'logs', `job/${job.metadata.name}`]);
    const found = logs.split('\n').find((l) => l.startsWith('RESULT '));
    assert(found, `${name} hasn't reported yet`);
    return found;
  });
  const outcome = JSON.parse(line.slice('RESULT '.length)) as string[];
  const wrong = targets.flatMap((t, i) =>
    outcome[i] === (t.open ? 'open' : 'blocked')
      ? []
      : [`${t.name} is ${outcome[i]}, expected ${t.open ? 'open' : 'blocked'}`],
  );
  assert(wrong.length === 0, `from ${name}: ${wrong.join('; ')}`);
}

async function networkRules() {
  const svc = (component: string, port: number, open: boolean): Target => ({
    name: component,
    host: `${RELEASE}-${component}.${NAMESPACE}.svc.cluster.local`,
    port,
    open,
  });
  const envoy = await envoyService();
  // A stranger in another namespace reaches the public door and nothing behind it. The open
  // target proves the probe itself works, so "blocked" can't just mean "broken".
  await probe('check-outsider', 'default', { app: 'check-outsider' }, [
    {
      name: 'envoy',
      host: `${envoy}.envoy-gateway-system.svc.cluster.local`,
      port: 80,
      open: true,
    },
    svc('postgres', 5432, false),
    svc('redis', 6379, false),
    svc('identity', 4001, false),
    svc('gateway', 4000, false),
  ]);
  // A pod inside the app gets only the connections its own rules list.
  await probe(
    'check-insider',
    NAMESPACE,
    {
      'app.kubernetes.io/instance': RELEASE,
      'app.kubernetes.io/component': 'smoke-test',
    },
    [
      svc('gateway', 4000, true),
      svc('identity', 4001, true),
      svc('postgres', 5432, false),
      svc('redis', 6379, false),
      { name: 'the internet', host: '1.1.1.1', port: 443, open: false },
    ],
  );
  return 'outsiders reach only the public door; insiders reach only what their rules list';
}

async function recovery() {
  const name = `${RELEASE}-discussion`;
  const before = await kubeJson<{ spec: { replicas: number } }>([
    '-n',
    NAMESPACE,
    'get',
    'deployment',
    name,
  ]);
  const scale = (n: number) =>
    kubectl(['-n', NAMESPACE, 'scale', `deployment/${name}`, `--replicas=${n}`]);
  try {
    await scale(0);
    await eventually(60, async () => {
      const page = await episodePage();
      assert(page.degraded.includes('discussion'), 'the page has not noticed discussion is down');
      assert(page.episode && page.show, 'the rest of the page is missing');
    });
  } finally {
    await scale(Math.max(1, before.spec.replicas));
  }
  await eventually(120, async () => {
    const page = await episodePage();
    assert(page.degraded.length === 0, `still degraded: ${page.degraded.join(', ')}`);
    assert(page.thread, 'the thread has not come back');
  });
  return 'with discussion down the page still loads without its thread, then heals by itself';
}

// ── Run ─────────────────────────────────────────────────────────────────────────────────────

async function envoyService() {
  const { items } = await kubeJson<{ items: Array<{ metadata: { name: string } }> }>([
    '-n',
    'envoy-gateway-system',
    'get',
    'services',
    '-l',
    `gateway.envoyproxy.io/owning-gateway-name=${RELEASE},gateway.envoyproxy.io/owning-gateway-namespace=${NAMESPACE}`,
  ]);
  const name = items[0]?.metadata.name;
  assert(name, `no Envoy proxy for Gateway ${NAMESPACE}/${RELEASE}`);
  return name;
}

async function checkApp() {
  await check('Demo data loads', seeded);
  await check('New posts arrive live', liveUpdate);
  await check('An AI overview appears', overview);
}

async function checkCluster() {
  await check('Workloads are ready', workloads);
  let forward: ChildProcess | undefined;
  try {
    const envoy = await envoyService();
    forward = spawn(
      'kubectl',
      [
        '--context',
        CONTEXT,
        '-n',
        'envoy-gateway-system',
        'port-forward',
        `service/${envoy}`,
        `${PORT}:80`,
      ],
      { stdio: 'ignore' },
    );
    await check('Requests reach the app', routing);
    await checkApp();
    await check('Prometheus collects everything', prometheus);
    await check('Grafana has the dashboards', grafana);
    await check('Autoscalers work', autoscaling);
    await check('Workers are added when jobs queue up', scaleUp);
    await check('Network rules hold', networkRules);
    await check('The page survives an outage', recovery);
  } catch (err) {
    await check('Requests reach the app', () => Promise.reject(err as Error));
  } finally {
    forward?.kill();
  }
}

async function main() {
  if (APP_ONLY) {
    console.log(`Checking the app at ${API}\n`);
    await checkApp();
  } else {
    console.log(`Checking ${CONTEXT}, namespace ${NAMESPACE}\n`);
    await checkCluster();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} checks passed.`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ').slice(0, 300);
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### Cluster check\n\n| | Check | Detail |\n|---|---|---|\n${results
        .map((r) => `| ${r.ok ? '✅' : '❌'} | ${cell(r.name)} | ${cell(r.detail)} |`)
        .join('\n')}\n`,
    );
  }
  process.exitCode = failed.length ? 1 : 0;
}

await main();
