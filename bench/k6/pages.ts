// The website itself: server-rendered HTML through Next.js, signed out.
import { check } from 'k6';
import http from 'k6/http';
import type { Options } from 'k6/options';
import { episodes, pickHot, shows } from './data.ts';
import { WEB, rate, saveAs, summaryTrendStats } from './lib.ts';

export const options: Options = {
  scenarios: { pages: rate(Number(__ENV.RATE || 5), __ENV.DURATION || '60s', 40) },
  thresholds: {
    http_req_failed: ['rate<0.005'],
    checks: ['rate>0.995'],
    // Time to first byte: what the visitor waits for before anything can appear.
    'http_req_waiting{name:home}': ['p(95)<800'],
    'http_req_waiting{name:show}': ['p(95)<800'],
    'http_req_waiting{name:episode}': ['p(95)<800'],
  },
  summaryTrendStats,
};
function page(name: string, path: string, marker: string): void {
  const res = http.get(WEB + path, { headers: { accept: 'text/html' }, tags: { name, kind: 'page' } });
  check(res, {
    [`${name} is 200`]: (r) => r.status === 200,
    [`${name} has its content`]: (r) => (r.body as string).includes(marker),
  });
}
export default function pages(): void {
  const roll = Math.random();
  if (roll < 0.3) page('home', '/', 'Episodic');
  else if (roll < 0.6) {
    const s = pickHot(shows);
    page('show', `/shows/${s.slug}`, '<h1');
  } else {
    const e = pickHot(episodes);
    page('episode', `/shows/${e.slug}/${e.season}/${e.number}`, '<h1');
  }
}
export const handleSummary = saveAs('pages');
