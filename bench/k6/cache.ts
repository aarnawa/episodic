// The same signed-out page views with the catalog's Redis cache on or off (CACHE_ENABLED).
// Signed out, so nothing but the cache differs between the two.
import type { Options } from 'k6/options';
import { episodes, pickHot, shows } from './data.ts';
import { rate, read, saveAs, summaryTrendStats } from './lib.ts';

export const options: Options = {
  scenarios: { cache: rate(Number(__ENV.RATE || 40), __ENV.DURATION || '45s') },
  thresholds: {
    http_req_failed: ['rate<0.005'],
    'http_req_duration{name:show page}': ['p(95)<1000'],
    'http_req_duration{name:episode page}': ['p(95)<1000'],
  },
  summaryTrendStats,
};
export default function cache(): void {
  if (Math.random() < 0.5) read('show page', `/v1/pages/show/${pickHot(shows).slug}`);
  else {
    const e = pickHot(episodes);
    read('episode page', `/v1/pages/episode/${e.slug}/${e.season}/${e.number}`);
  }
}
export const handleSummary = saveAs(__ENV.NAME || 'cache');
