// Steady browsing. Pass: fewer than 0.5% of requests fail and 95% of reads finish in 300 ms,
// the same promises as the availability and read-latency SLOs.
import type { Options } from 'k6/options';
import { pageView } from './data.ts';
import { rate, saveAs, summaryTrendStats } from './lib.ts';

const pages = ['episode page', 'thread posts', 'home page', 'show page', 'profile page', 'search'];
export const options: Options = {
  scenarios: { browse: rate(Number(__ENV.RATE || 40), __ENV.DURATION || '2m') },
  thresholds: {
    http_req_failed: ['rate<0.005'],
    checks: ['rate>0.995'],
    'http_req_duration{kind:read}': ['p(95)<300'],
    dropped_iterations: ['count<1'],
    // No limit of their own: naming them makes k6 report each route separately.
    ...Object.fromEntries(pages.map((p) => [`http_req_duration{name:${p}}`, ['p(95)<1000']])),
  },
  summaryTrendStats,
};
export default pageView;
export const handleSummary = saveAs('browse');
