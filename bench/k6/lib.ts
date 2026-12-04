import { check } from 'k6';
import http, { type Params, type Response } from 'k6/http';

export const API = __ENV.API || 'http://gateway:4000';
export const WEB = __ENV.WEB || 'http://web:3000';

/** A read: named by route template (so ids don't split the numbers) and checked for a 200. */
export function read(name: string, path: string, headers: Record<string, string> = {}, base = API): Response {
  const params: Params = { headers: { accept: 'application/json', ...headers }, tags: { name, kind: 'read' } };
  const res = http.get(base + path, params);
  check(res, { [`${name} is 200`]: (r) => r.status === 200 });
  return res;
}

/** What the run promises to send, e.g. `rate(60, '2m')` page views a second. */
export const rate = (perSecond: number, duration: string, vus = Math.max(20, perSecond)) => ({
  executor: 'constant-arrival-rate' as const,
  rate: perSecond,
  timeUnit: '1s',
  duration,
  preAllocatedVUs: vus,
  maxVUs: vus * 4,
});

/** Saves every number k6 measured for bench/src/report.ts, and prints a short version. */
export const saveAs = (name: string) => (data: unknown) => {
  const d = data as { metrics: Record<string, { values: Record<string, number> }> };
  const v = (metric: string, stat: string) => d.metrics[metric]?.values[stat] ?? NaN;
  return {
    // CI only needs the pass or fail, and has nowhere to keep the file.
    ...(__ENV.NO_FILE ? {} : { [`/out/${name}.json`]: JSON.stringify(data, null, 2) }),
    stdout:
      `${name}: ${v('http_reqs', 'count')} requests at ${v('http_reqs', 'rate').toFixed(1)}/s, ` +
      `p50 ${v('http_req_duration', 'med').toFixed(0)} ms, p95 ${v('http_req_duration', 'p(95)').toFixed(0)} ms, ` +
      `p99 ${v('http_req_duration', 'p(99)').toFixed(0)} ms, ${(v('http_req_failed', 'rate') * 100).toFixed(2)}% failed\n`,
  };
};
export const summaryTrendStats = ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max', 'count'];
