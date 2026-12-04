// People posting and voting in a handful of threads while bench/src/listeners.ts holds those
// threads open. Writers are spread out so nobody hits the 8-posts-a-minute limit.
import { check } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';
import type { Options } from 'k6/options';
import { episodes, users } from './data.ts';
import { API, rate, saveAs, summaryTrendStats } from './lib.ts';

const THREADS = Number(__ENV.THREADS || 5);
const DURATION = __ENV.DURATION || '60s';
export const options: Options = {
  scenarios: {
    posts: { ...rate(Number(__ENV.POSTS || 5), DURATION, 30), exec: 'post' },
    votes: { ...rate(Number(__ENV.VOTES || 15), DURATION, 30), exec: 'vote' },
  },
  thresholds: {
    http_req_failed: ['rate<0.005'],
    checks: ['rate>0.995'],
    'http_req_duration{name:create post}': ['p(95)<300'],
    'http_req_duration{name:vote}': ['p(95)<300'],
  },
  setupTimeout: '30s',
  summaryTrendStats,
};

const send = (method: 'POST' | 'PUT', name: string, path: string, cookie: string, body: object) =>
  http.request(method, API + path, JSON.stringify(body), {
    headers: { 'content-type': 'application/json', cookie },
    tags: { name, kind: 'write' },
  });

interface Votable {
  id: string;
  author: { handle: string };
}
export function setup(): { posts: Votable[] } {
  const posts: Votable[] = [];
  for (const e of episodes.slice(0, THREADS)) {
    const res = http.get(`${API}/v1/threads/${e.threadId}/posts?sort=top`, { tags: { name: 'setup' } });
    for (const p of res.json('items') as unknown as Votable[]) posts.push({ id: p.id, author: { handle: p.author.handle } });
  }
  return { posts };
}

export function post(): void {
  const n = exec.scenario.iterationInTest;
  const thread = episodes[n % THREADS]!;
  const res = send('POST', 'create post', `/v1/threads/${thread.threadId}/posts`, users[n % users.length]!.cookie, {
    body: `Live take ${n}: that last scene changes how the whole season reads.`,
  });
  check(res, { 'post created': (r) => r.status === 201 });
}

export function vote({ posts }: { posts: Votable[] }): void {
  const n = exec.scenario.iterationInTest;
  const post = posts[(n * 7) % posts.length]!;
  // Nobody may vote on their own post, so the next person along does it instead.
  let voter = users[(n * 13 + 5) % users.length]!;
  if (voter.handle === post.author.handle) voter = users[(n * 13 + 6) % users.length]!;
  const res = send('PUT', 'vote', `/v1/posts/${post.id}/vote`, voter.cookie, { value: n % 3 === 0 ? -1 : 1 });
  check(res, { 'vote handled': (r) => r.status === 200 });
}
export const handleSummary = saveAs('live');
