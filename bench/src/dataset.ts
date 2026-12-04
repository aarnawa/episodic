/**
 * Fills the benchmark stack through its public API: the normal seed (real shows, hand-written
 * discussion), then generated volume. Everything comes from a fixed random seed, so two runs
 * make the same users, posts, votes and logs.
 */
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { EpisodePage, ShowPage, ShowSummary } from '@episodic/contracts';
import { API, RESULTS, ROOT, show } from './stack.ts';

const USERS = 150;
const HOT_EPISODES = 12;
const EPISODES = 60;
const POSTS = { hot: 100, rest: 20 };
const VOTES = 4000;
const LOGS = 1500;

export interface DatasetSize {
  users: number;
  shows: number;
  episodes: number;
  posts: number;
  votes: number;
  logs: number;
}

/** A small seeded generator (mulberry32): the same numbers every run. */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

async function call<T>(method: string, path: string, opts: { body?: unknown; cookie?: string; ip?: string } = {}) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(API + path, {
      method,
      headers: {
        accept: 'application/json',
        ...(opts.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(opts.cookie ? { cookie: opts.cookie } : {}),
        // Sign-ups are limited per address, so each person gets their own.
        ...(opts.ip ? { 'x-forwarded-for': opts.ip } : {}),
      },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    if (res.status === 429 && attempt <= 20) {
      await sleep((Number(res.headers.get('retry-after')) || 5) * 1000 + 200);
      continue;
    }
    if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${text.slice(0, 200)}`);
    const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    return { data: JSON.parse(text) as T, cookie };
  }
}

/** Runs `fn` over `items`, at most `limit` at a time. */
async function pool<T>(items: T[], limit: number, fn: (item: T, i: number) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (next < items.length) {
        const i = next++;
        await fn(items[i]!, i);
      }
    }),
  );
}

const TAKES = [
  'The cold open does more in four minutes than most shows manage in a season.',
  'I keep going back and forth on that ending. It’s bold, but it costs the story something.',
  'Best use of silence this year. Nobody talks for a full minute and I couldn’t look away.',
  'The pacing drags in the middle third, and the subplot at the hospital never pays off.',
  'That performance deserves every award going. The kitchen scene alone is a masterclass.',
  'Did anyone else catch the callback to the pilot? Same framing, same song, opposite meaning.',
  'I wanted to like this one more. The twist was clear from the first scene.',
  'The way they shot the train sequence, all in one take, is absurd for television.',
  'Not convinced by the reveal. It only works if she forgot everything she learned last week.',
  'Easily the funniest episode so far, and then it breaks your heart in the last shot.',
];
const REPLIES = [
  'Agree, and it lands harder on a rewatch.',
  'I read that scene the other way. He knew all along.',
  'This is exactly it. The score gives it away too.',
  'Hard disagree, but I see why you’d say that.',
];

export async function createDataset(): Promise<DatasetSize> {
  const seeded = await show(process.execPath, ['scripts/seed.ts'], { SEED_API_URL: API, SEED_ORIGIN: 'http://localhost:13000' });
  if (seeded !== 0) throw new Error('The seed failed.');
  console.log('\nGenerated volume');
  const rnd = random(20261203);
  const any = <T>(list: T[]): T => list[Math.floor(rnd() * list.length)]!;

  const users: { id: string; handle: string; cookie: string }[] = [];
  await pool(Array.from({ length: USERS }, (_, i) => i), 4, async (i) => {
    const handle = `bench_${String(i).padStart(3, '0')}`;
    const { data, cookie } = await call<{ user: { id: string } }>('POST', '/v1/auth/register', {
      body: {
        email: `${handle}@bench.episodic.test`,
        handle,
        displayName: `Bench ${i}`,
        password: randomBytes(18).toString('base64url'),
      },
      ip: `10.200.${Math.floor(i / 200)}.${(i % 200) + 1}`,
    });
    users[i] = { id: data.user.id, handle, cookie };
  });
  console.log(`  ${users.length} users`);

  const { data: list } = await call<{ items: ShowSummary[] }>('GET', '/v1/shows?sort=popular');
  const shows = [...list.items].sort((a, b) => a.slug.localeCompare(b.slug));
  const targets: {
    slug: string; showId: string; season: number; number: number; episodeId: string; threadId: string;
  }[] = [];
  for (const s of shows) {
    if (targets.length >= EPISODES) break;
    const { data: page } = await call<ShowPage>('GET', `/v1/pages/show/${s.slug}`);
    const aired = page.episodes.filter((e) => e.aired).slice(0, 4);
    for (const e of aired) {
      for (let tries = 0; ; tries++) {
        const { data: ep } = await call<EpisodePage>('GET', `/v1/pages/episode/${s.slug}/${e.season}/${e.number}`);
        if (ep.thread) {
          targets.push({ slug: s.slug, showId: s.id, season: e.season, number: e.number, episodeId: e.id, threadId: ep.thread.id });
          break;
        }
        // Threads are created from the import event, so a new one may take a moment.
        if (tries > 30) throw new Error(`no thread for ${s.slug} ${e.season}x${e.number}`);
        await sleep(1000);
      }
      if (targets.length >= EPISODES) break;
    }
  }
  // Hot episodes first: the k6 scripts send half the traffic to the first fifth of the list.
  const plan = targets.flatMap((t, i) => Array.from({ length: i < HOT_EPISODES ? POSTS.hot : POSTS.rest }, () => t));
  const byThread = new Map<string, { id: string; author: string }[]>();
  let posts = 0;
  const authors = plan.map(() => any(users));
  const bodies = plan.map((_, i) => `${any(TAKES)} (${i})`);
  const isReply = plan.map(() => rnd() < 0.4);
  await pool(plan, 24, async (t, i) => {
    const existing = byThread.get(t.threadId) ?? [];
    const parent = isReply[i] && existing.length ? existing[i % existing.length] : undefined;
    const author = authors[i]!;
    const { data } = await call<{ id: string }>('POST', `/v1/threads/${t.threadId}/posts`, {
      cookie: author.cookie,
      body: { body: parent ? `${REPLIES[i % REPLIES.length]} (${i})` : bodies[i], ...(parent ? { parentId: parent.id } : {}) },
    });
    if (!parent) byThread.set(t.threadId, [...existing, { id: data.id, author: author.handle }]);
    posts++;
  });
  console.log(`  ${posts} posts in ${targets.length} threads`);

  const all = [...byThread.values()].flat();
  let votes = 0;
  const voteJobs = Array.from({ length: VOTES }, () => ({ post: any(all), voter: any(users), value: rnd() < 0.8 ? 1 : -1 }));
  await pool(voteJobs.filter((v) => v.post.author !== v.voter.handle), 24, async ({ post, voter, value }) => {
    await call('PUT', `/v1/posts/${post.id}/vote`, { cookie: voter.cookie, body: { value } });
    votes++;
  });
  console.log(`  ${votes} votes`);

  let logs = 0;
  const logJobs = Array.from({ length: LOGS }, () => ({ t: any(targets), user: any(users), rating: 1 + Math.floor(rnd() * 10) }));
  await pool(logJobs, 24, async ({ t, user, rating }) => {
    await call('POST', '/v1/logs', {
      cookie: user.cookie,
      body: { showId: t.showId, episodeId: t.episodeId, season: t.season, episode: t.number, rating, liked: rating > 8, review: null, reviewHasSpoilers: false },
    });
    logs++;
  });
  console.log(`  ${logs} logs`);

  const size = { users: users.length, shows: shows.length, episodes: targets.length, posts, votes, logs };
  writeFileSync(
    join(RESULTS, 'dataset.json'),
    JSON.stringify({ users, episodes: targets, shows: shows.map(({ slug, name }) => ({ slug, name })), size }),
  );
  return size;
}

if (process.argv[1] === join(ROOT, 'bench/src/dataset.ts')) await createDataset();
