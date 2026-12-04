// One gateway call per episode page, against a browser fetching the parts itself. Signed in,
// the parts are six calls in two waves: the episode first (its ids are needed for the rest),
// then five at once. RTT_MS adds one network round trip before each wave, for both ways.
import { check, sleep } from 'k6';
import encoding from 'k6/encoding';
import crypto from 'k6/crypto';
import http, { type Response } from 'k6/http';
import { Counter, Trend } from 'k6/metrics';
import type { Options } from 'k6/options';
import { episodes, pickHot, users } from './data.ts';
import { rate, read, saveAs, summaryTrendStats } from './lib.ts';

const RTT = Number(__ENV.RTT_MS || 0) / 1000;
const DURATION = __ENV.DURATION || '40s';
const perSecond = Number(__ENV.RATE || 10);
export const options: Options = {
  scenarios: {
    one_call: { ...rate(perSecond, DURATION, 40), exec: 'oneCall' },
    separate: { ...rate(perSecond, DURATION, 40), exec: 'separate', startTime: '50s' },
  },
  thresholds: { http_req_failed: ['rate<0.005'], checks: ['rate>0.995'] },
  summaryTrendStats,
};

const pageTime = { one: new Trend('page_one_call', true), many: new Trend('page_separate', true) };
const pageBytes = { one: new Trend('bytes_one_call'), many: new Trend('bytes_separate') };
const calls = { one: new Counter('calls_one_call'), many: new Counter('calls_separate') };

export function oneCall(): void {
  const e = pickHot(episodes);
  const started = Date.now();
  sleep(RTT);
  const res = read('episode page', `/v1/pages/episode/${e.slug}/${e.season}/${e.number}`, { cookie: users[0]!.cookie });
  pageTime.one.add(Date.now() - started);
  pageBytes.one.add((res.body as string).length);
  calls.one.add(1);
}

/** The short-lived token the gateway would send; the services accept nothing else. */
function internalToken(): string {
  const b64 = (o: object) => encoding.b64encode(JSON.stringify(o), 'rawurl');
  const now = Math.floor(Date.now() / 1000);
  const head = `${b64({ alg: 'HS256' })}.${b64({
    svc: 'bench', sub: __ENV.USER_ID, handle: users[0]!.handle, role: 'member',
    iss: 'episodic', aud: 'episodic-internal', iat: now, exp: now + 60,
  })}`;
  return `${head}.${crypto.hmac('sha256', __ENV.INTERNAL_JWT_SECRET!, head, 'base64rawurl')}`;
}

export function separate(): void {
  const e = pickHot(episodes);
  const started = Date.now();
  const headers = { accept: 'application/json', authorization: `Bearer ${internalToken()}` };
  const params = { headers, tags: { name: 'part', kind: 'part' } };
  sleep(RTT);
  const first = http.get(`http://catalog:4002/shows/${e.slug}/episodes/${e.season}/${e.number}`, params);
  sleep(RTT);
  const rest = http.batch([
    ['GET', `http://catalog:4002/shows/${e.showId}/episodes?season=${e.season}`, null, params],
    ['GET', `http://discussion:4004/threads/episode/${e.showId}/${e.season}/${e.number}`, null, params],
    ['GET', `http://insight:4005/overviews/episode/${e.showId}/${e.season}/${e.number}`, null, params],
    ['GET', `http://journal:4003/progress/me?showIds=${e.showId}`, null, params],
    ['GET', `http://journal:4003/logs/me?episodeId=${e.episodeId}`, null, params],
  ]) as Response[];
  pageTime.many.add(Date.now() - started);
  const all = [first, ...rest];
  check(all, { 'every part is 200': (rs) => rs.every((r) => r.status === 200) });
  pageBytes.many.add(all.reduce((n, r) => n + ((r.body as string | null)?.length ?? 0), 0));
  calls.many.add(all.length);
}
export const handleSummary = saveAs(__ENV.NAME || 'aggregation');
