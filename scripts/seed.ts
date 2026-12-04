/**
 * Seeds Episodic through its public API, the way any client would:
 * - 12 fictional users who follow each other;
 * - about 40 real shows imported from TVmaze;
 * - hand-written discussion, reviews and votes for six episodes, enough for AI overviews.
 *
 * It's safe to re-run. Existing users sign in again, shows already imported are reused, and an
 * episode that already has posts is left alone. It respects the gateway's rate limits, waiting
 * when asked to slow down, so a first run takes a few minutes.
 *
 *   pnpm seed                                        # gateway on http://localhost:4000
 *   SEED_API_URL=http://localhost:8080/api pnpm seed  # Kubernetes (or just: make seed)
 *
 * SEED_SHOWS=discussed imports only the shows that have discussions (the cluster check uses it).
 *
 * Seed users' passwords are derived from SEED_SECRET (default: a fixed local value), so a
 * re-run can sign them in. Don't seed a shared environment with the default.
 */
import { createHmac } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { EpisodePage, RemoteShow, ShowSummary } from '../packages/contracts/src/index.ts';
import { DISCUSSIONS, SHOWS, USERS, type SeedEpisode } from './seed/fixtures.ts';

const API = (process.env.SEED_API_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const ORIGIN = process.env.SEED_ORIGIN ?? new URL(API).origin;
const SECRET = process.env.SEED_SECRET ?? 'episodic-local-seed';
const THREAD_WAIT_MS = 120_000;

class ApiError extends Error {
  readonly status: number;
  constructor(status: number, detail: string) {
    super(`${status}: ${detail}`);
    this.status = status;
  }
}

const say = (msg: string) => console.log(msg);

/** A signed-in (or anonymous) API client with its own session cookie. */
class Client {
  #cookie = '';
  readonly label: string;
  constructor(label: string) {
    this.label = label;
  }

  async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(API + path, {
        method,
        headers: {
          accept: 'application/json',
          origin: ORIGIN,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(this.#cookie ? { cookie: this.#cookie } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
      const cookies = res.headers.getSetCookie();
      if (cookies.length) this.#cookie = cookies.map((c) => c.split(';')[0]).join('; ');

      if (res.status === 429 && attempt <= 10) {
        const wait = Number(res.headers.get('retry-after')) || 10;
        say(
          `  … @${this.label} is rate limited on ${method} ${path.split('?')[0]}; waiting ${wait}s`,
        );
        await sleep(wait * 1000 + 250);
        continue;
      }
      if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt <= 3) {
        await sleep(1000 * attempt);
        continue;
      }
      const text = await res.text();
      const data = text ? (JSON.parse(text) as unknown) : undefined;
      if (!res.ok) {
        const problem = data as { detail?: string; title?: string } | undefined;
        throw new ApiError(res.status, problem?.detail ?? problem?.title ?? res.statusText);
      }
      return data as T;
    }
  }
}

/** Runs `fn` over `items` with at most `limit` in flight. */
async function pool<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!, i);
      }
    }),
  );
  return out;
}

const passwordFor = (handle: string) =>
  createHmac('sha256', SECRET).update(handle).digest('base64url').slice(0, 24);
const sameName = (a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'base' }) === 0;

/** The part of a sign-in response the seed needs. */
interface Session {
  user: { id: string } | null;
}

interface Member {
  client: Client;
  id: string;
  handle: string;
}

async function signIn(): Promise<Map<string, Member>> {
  say(`Users (${USERS.length})`);
  const members = new Map<string, Member>();
  for (const u of USERS) {
    const client = new Client(u.handle);
    const email = `${u.handle}@seed.episodic.test`;
    const password = passwordFor(u.handle);
    let session: Session;
    let created = true;
    try {
      session = await client.call<Session>('POST', '/v1/auth/register', {
        email,
        handle: u.handle,
        displayName: u.displayName,
        password,
      });
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 409) throw err;
      created = false;
      session = await client.call<Session>('POST', '/v1/auth/login', { email, password });
    }
    if (!session.user) throw new Error(`No session for @${u.handle}`);
    if (created) await client.call('PATCH', '/v1/me', { bio: u.bio });
    members.set(u.handle, { client, id: session.user.id, handle: u.handle });
    say(`  ${created ? '+' : '='} @${u.handle}`);
  }

  // Everyone follows the next four people, so every feed has activity in it.
  const list = [...members.values()];
  await pool(list, 4, async (m, i) => {
    for (let k = 1; k <= 4; k++) {
      const other = list[(i + k) % list.length]!;
      await m.client.call('PUT', `/v1/users/${other.id}/follow`);
    }
  });
  return members;
}

async function importShows(members: Member[]): Promise<Map<string, ShowSummary>> {
  const discussed = new Set(DISCUSSIONS.map((d) => d.show));
  const wantedShows =
    process.env.SEED_SHOWS === 'discussed' ? SHOWS.filter((s) => discussed.has(s.name)) : SHOWS;
  say(`\nShows (${wantedShows.length})`);
  const shows = new Map<string, ShowSummary>();
  const failed: string[] = [];
  // Imports are spread across users: each may import 10 shows per 5 minutes.
  await pool(wantedShows, 3, async (wanted, i) => {
    const client = members[i % members.length]!.client;
    try {
      const matches = (premiered: string | null) =>
        !wanted.premiered || (premiered ?? '').startsWith(wanted.premiered);
      // Search answers with local results only when TVmaze is busy (the catalog keeps search
      // fast for people typing), so a missing match is retried a few times before giving up.
      let remote: RemoteShow | undefined;
      for (let attempt = 1; ; attempt++) {
        const found = await client.call<{ items: ShowSummary[]; remote: RemoteShow[] }>(
          'GET',
          `/v1/search?q=${encodeURIComponent(wanted.name)}`,
        );
        const local = found.items.find(
          (s) => sameName(s.name, wanted.name) && matches(s.premiered),
        );
        if (local) {
          shows.set(wanted.name, local);
          say(`  = ${local.name}`);
          return;
        }
        remote = found.remote.find((s) => sameName(s.name, wanted.name) && matches(s.premiered));
        if (remote || attempt === 6) break;
        await sleep(1500 + Math.random() * 1500);
      }
      if (!remote) throw new Error('no TVmaze match');
      const { show } = await client.call<{ show: ShowSummary; created: boolean }>(
        'POST',
        '/v1/shows/import',
        {
          tvmazeId: remote.tvmazeId,
        },
      );
      shows.set(wanted.name, show);
      say(`  + ${show.name}`);
    } catch (err) {
      failed.push(wanted.name);
      say(`  ! ${wanted.name}: ${(err as Error).message}`);
    }
  });
  if (failed.length === wantedShows.length) {
    throw new Error('No show could be imported. Can the catalog service reach api.tvmaze.com?');
  }
  return shows;
}

/** Episode threads are created asynchronously after an import, so wait for this one. */
async function episodeThread(client: Client, show: ShowSummary, season: number, episode: number) {
  const deadline = Date.now() + THREAD_WAIT_MS;
  for (;;) {
    try {
      const page = await client.call<EpisodePage>(
        'GET',
        `/v1/pages/episode/${show.slug}/${season}/${episode}`,
      );
      if (page.thread) return { page, thread: page.thread };
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 404) throw err;
    }
    if (Date.now() > deadline) {
      throw new Error(
        `no thread for ${show.name} S${season}E${episode} after ${THREAD_WAIT_MS / 1000}s`,
      );
    }
    await sleep(2000);
  }
}

async function discuss(members: Map<string, Member>, show: ShowSummary, ep: SeedEpisode) {
  const code = `S${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')}`;
  const member = (handle: string) => {
    const m = members.get(handle);
    if (!m) throw new Error(`fixture user @${handle} is missing`);
    return m;
  };
  const everyone = [...members.values()];
  const { page, thread } = await episodeThread(everyone[0]!.client, show, ep.season, ep.episode);
  if (thread.postCount > 0) {
    say(`  = ${show.name} ${code} already has ${thread.postCount} posts`);
    return { posts: 0, logs: 0 };
  }

  let posts = 0;
  for (const p of ep.posts) {
    const post = await member(p.by).client.call<{ id: string }>(
      'POST',
      `/v1/threads/${thread.id}/posts`,
      {
        body: p.body,
      },
    );
    posts++;
    for (const r of p.replies ?? []) {
      await member(r.by).client.call('POST', `/v1/threads/${thread.id}/posts`, {
        body: r.body,
        parentId: post.id,
      });
      posts++;
    }
    const voters = everyone.filter((m) => m.handle !== p.by).slice(0, p.votes ?? 0);
    await pool(voters, 4, (v) => v.client.call('PUT', `/v1/posts/${post.id}/vote`, { value: 1 }));
  }

  for (const l of ep.logs) {
    await member(l.by).client.call('POST', '/v1/logs', {
      showId: show.id,
      episodeId: page.episode.id,
      season: ep.season,
      episode: ep.episode,
      rating: l.rating,
      liked: l.liked ?? false,
      review: l.review ?? null,
      reviewHasSpoilers: l.spoilers ?? false,
    });
  }
  say(`  + ${show.name} ${code}: ${posts} posts, ${ep.logs.length} reviews`);
  return { posts, logs: ep.logs.length };
}

async function main() {
  const started = Date.now();
  say(`Seeding ${API}\n`);
  try {
    await new Client('probe').call('GET', '/v1/session');
  } catch (err) {
    throw new Error(
      `The gateway isn't answering at ${API} (${(err as Error).message}). Is Episodic running?`,
      {
        cause: err,
      },
    );
  }

  const members = await signIn();
  const shows = await importShows([...members.values()]);

  say('\nDiscussions');
  let posts = 0;
  let logs = 0;
  for (const d of DISCUSSIONS) {
    const show = shows.get(d.show);
    if (!show) {
      say(`  ! ${d.show} wasn't imported; skipping its discussion`);
      continue;
    }
    for (const ep of d.episodes) {
      const added = await discuss(members, show, ep);
      posts += added.posts;
      logs += added.logs;
    }
  }

  say(
    `\nDone in ${Math.round((Date.now() - started) / 1000)}s: ${members.size} users, ${shows.size} shows, ` +
      `${posts} posts and ${logs} reviews added.`,
  );
  if (posts)
    say(
      'The insight worker writes AI overviews for the discussed episodes over the next minute or so.',
    );
}

main().catch((err: Error) => {
  console.error(`\nSeed failed: ${err.message}`);
  process.exit(1);
});
