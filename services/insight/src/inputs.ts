import type { InternalPost, LogEntry } from '@episodic/contracts';

/** What a provider summarises. Posts and reviews carry short refs (p1, r1) that citations use. */
export interface OverviewInput {
  scope: 'episode' | 'season' | 'show';
  /** Human label, e.g. "Doc, S01E09 “When It Rains...”" or "Doc, seasons 1–2". */
  label: string;
  posts: (InternalPost & { ref: string })[];
  reviews: (LogEntry & { ref: string })[];
  /** Earlier episode overviews, for season and show scopes. Context only, never cited. */
  episodeSummaries: { code: string; headline: string; consensus: string }[];
  totalPosts: number;
}

const MAX_BODY = 1200;

/**
 * Pick at most `max` posts: ranked by votes, replies, substance and freshness, then taken
 * round-robin across threads so one busy thread can't drown out the rest.
 */
export function selectPosts(posts: InternalPost[], max: number, now = Date.now()): InternalPost[] {
  const score = (p: InternalPost) => {
    const ageDays = (now - Date.parse(p.createdAt)) / 86_400_000;
    const substance = Math.log2(2 + Math.min(p.body.length, 2000) / 80);
    return (Math.max(p.score, -5) + 2 * p.replyCount + 3) * substance * Math.exp(-ageDays / 60);
  };
  const byThread = new Map<string, InternalPost[]>();
  for (const p of [...posts].sort((a, b) => score(b) - score(a))) {
    const list = byThread.get(p.threadId) ?? [];
    list.push(p);
    byThread.set(p.threadId, list);
  }
  const queues = [...byThread.values()];
  const picked: InternalPost[] = [];
  while (picked.length < max && queues.some((q) => q.length)) {
    for (const q of queues) {
      const next = q.shift();
      if (next) picked.push(next);
      if (picked.length >= max) break;
    }
  }
  return picked;
}

export function withRefs(posts: InternalPost[], reviews: LogEntry[]) {
  return {
    posts: posts.map((p, i) => ({ ...p, body: p.body.slice(0, MAX_BODY), ref: `p${i + 1}` })),
    reviews: reviews.map((r, i) => ({ ...r, review: r.review?.slice(0, MAX_BODY) ?? null, ref: `r${i + 1}` })),
  };
}
