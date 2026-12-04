// The short version CI runs: a light load on a small cluster, with room for a slow runner.
// It proves the app holds up under concurrent traffic; the real numbers come from `pnpm bench`.
import { check } from 'k6';
import http from 'k6/http';
import type { Options } from 'k6/options';
import { rate, saveAs, summaryTrendStats } from './lib.ts';

const API = __ENV.API || 'http://localhost:8080/api';
const EPISODE = '/v1/pages/episode/breaking-bad/5/14';
export const options: Options = {
  scenarios: { smoke: rate(Number(__ENV.RATE || 5), __ENV.DURATION || '30s', 20) },
  thresholds: { http_req_failed: ['rate<0.01'], checks: ['rate>0.99'], http_req_duration: ['p(95)<1000'] },
  summaryTrendStats,
};
export default function smoke(): void {
  const res = http.batch([
    ['GET', `${API}/v1/pages/home`, null, { tags: { name: 'home page' } }],
    ['GET', `${API}/v1/pages/show/breaking-bad`, null, { tags: { name: 'show page' } }],
    ['GET', API + EPISODE, null, { tags: { name: 'episode page' } }],
  ]);
  for (const r of res) check(r, { 'is 200': (x) => x.status === 200 });
}
export const handleSummary = saveAs('smoke');
