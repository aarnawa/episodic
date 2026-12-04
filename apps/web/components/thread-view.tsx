'use client';
import type { LiveMessage, PostNodeView, PostView, UserLite } from '@episodic/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { messageOf, send } from '@/lib/client';
import { count } from '@/lib/format';
import { addPost, hasPost, removePost, replacePost, updatePost, votedScore, type Posts } from '@/lib/thread';
import { Composer } from './composer';
import { Post, type PostActions } from './post';

type Sort = 'top' | 'new' | 'controversial';
const SORTS: Record<Sort, string> = { top: 'Top', new: 'New', controversial: 'Arguments' };
type PageOf = { items: PostNodeView[]; nextCursor: string | null };

export function ThreadView({
  threadId,
  heading,
  postCount,
  initial,
  initialCursor,
  sort,
  base,
  me,
  signInNext,
}: {
  threadId: string;
  heading: string;
  postCount: number;
  initial: Posts | null;
  initialCursor: string | null;
  sort: Sort;
  base: string;
  me: UserLite | null;
  signInNext: string;
}) {
  const router = useRouter();
  const list = useRef<HTMLUListElement>(null);
  const [posts, setPosts] = useState<Posts>(initial ?? []);
  const [cursor, setCursor] = useState(initialCursor);
  const [failed, setFailed] = useState(initial === null);
  const [total, setTotal] = useState(postCount);
  const [waiting, setWaiting] = useState<string[]>([]);
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(posts);
  latest.current = posts;
  const meId = me?.id ?? null;

  // Where to land once the posts just asked for are on the page.
  const goTo = useRef<string | null>(null);
  useEffect(() => {
    if (!goTo.current) return;
    const el = document.getElementById(`post-${goTo.current}`);
    goTo.current = null;
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: 'center' });
  }, [posts]);

  // Live: votes update in place. New posts wait behind a pill, so nothing jumps while reading.
  useEffect(() => {
    const source = new EventSource(`/api/v1/live?threads=${threadId}`);
    const read = (e: Event) => JSON.parse((e as MessageEvent<string>).data) as LiveMessage;
    source.addEventListener('post.created', (e) => {
      const m = read(e);
      if (m.kind !== 'post.created' || m.authorId === meId) return;
      setWaiting((w) => (w.includes(m.postId) || hasPost(latest.current, m.postId) ? w : [...w, m.postId]));
    });
    source.addEventListener('post.voted', (e) => {
      const m = read(e);
      if (m.kind === 'post.voted') setPosts((ps) => updatePost(ps, m.postId, (p) => ({ ...p, score: m.score })));
    });
    return () => source.close();
  }, [threadId, meId]);

  const fetchPage = useCallback(
    (after?: string) => send<PageOf>('GET', `/v1/threads/${threadId}/posts?sort=${sort}&limit=30${after ? `&cursor=${encodeURIComponent(after)}` : ''}`),
    [threadId, sort],
  );

  async function showWaiting() {
    setBusy(true);
    setError(null);
    const first = waiting[0];
    try {
      const fresh = await fetchPage();
      goTo.current = first ?? null;
      setPosts(fresh.items);
      setCursor(fresh.nextCursor);
      setFailed(false);
      setTotal((t) => t + waiting.length);
      setWaiting([]);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }
  async function more() {
    if (!cursor) return;
    setBusy(true);
    setError(null);
    try {
      const next = await fetchPage(cursor);
      setPosts((ps) => [...ps, ...next.items.filter((p) => !hasPost(ps, p.id))]);
      setCursor(next.nextCursor);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function create(body: string, mentionsLater: boolean, parent: PostNodeView | null) {
    if (!me) return;
    const pendingId = `pending-${crypto.randomUUID()}`;
    const draft: PostNodeView = {
      id: pendingId, threadId, parentId: parent?.id ?? null, depth: parent ? parent.depth + 1 : 0,
      authorId: me.id, author: me, body, html: escapeText(body), score: 0, myVote: 0, replyCount: 0,
      mentionsLater: false, state: 'visible', createdAt: new Date().toISOString(), editedAt: null, replies: [],
    };
    setPosts((ps) => addPost(ps, draft));
    try {
      const saved = await send<PostView>('POST', `/v1/threads/${threadId}/posts`, { body, mentionsLater, parentId: parent?.id ?? null });
      setPosts((ps) => replacePost(ps, pendingId, { ...saved, replies: [] }));
      setTotal((t) => t + 1);
    } catch (err) {
      setPosts((ps) => removePost(ps, pendingId));
      throw err;
    }
  }

  const actions: PostActions = {
    me,
    replyingTo,
    setReplyingTo,
    askSignIn: () => router.push(`/signin?next=${encodeURIComponent(signInNext)}`),
    async vote(post, value) {
      const before = { score: post.score, myVote: post.myVote };
      setPosts((ps) => updatePost(ps, post.id, (p) => ({ ...p, myVote: value, score: votedScore(p.score, p.myVote, value) })));
      try {
        const res = await send<{ score: number; myVote: number }>('PUT', `/v1/posts/${post.id}/vote`, { value });
        setPosts((ps) => updatePost(ps, post.id, (p) => ({ ...p, score: res.score, myVote: res.myVote as -1 | 0 | 1 })));
      } catch (err) {
        setPosts((ps) => updatePost(ps, post.id, (p) => ({ ...p, ...before })));
        throw err;
      }
    },
    async reply(parent, body, later) {
      await create(body, later, parent);
      setReplyingTo(null);
    },
    async remove(post) {
      await send('DELETE', `/v1/posts/${post.id}`);
      setPosts((ps) => updatePost(ps, post.id, (p) => ({ ...p, state: 'deleted', body: '', html: '' })));
    },
  };

  // j and k move between posts, r replies, like other forums.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || t.closest('input, textarea, select, dialog, [contenteditable]')) return;
      if (!['j', 'k', 'r'].includes(e.key)) return;
      const all = [...(list.current?.querySelectorAll<HTMLElement>('[data-post]') ?? [])];
      const now = all.findIndex((el) => el.contains(document.activeElement));
      if (e.key === 'r') {
        const id = all[now]?.dataset.post;
        if (!id) return;
        e.preventDefault();
        if (meId) setReplyingTo(id);
        return;
      }
      const el = all[e.key === 'j' ? Math.min(now + 1, all.length - 1) : Math.max(now - 1, 0)];
      if (!el) return;
      e.preventDefault();
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [meId]);

  return (
    <section aria-labelledby="thread-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="thread-title" className="text-2xl">
          {heading} <span className="text-base font-semibold tracking-normal text-soft" style={{ fontStretch: '100%' }}>{count(total, 'post')}</span>
        </h2>
        <nav aria-label="Sort posts" className="flex gap-1">
          {(Object.keys(SORTS) as Sort[]).map((s) => (
            <Link key={s} href={`${base}sort=${s}#thread`} scroll={false} className="tab" aria-current={s === sort ? 'page' : undefined}>{SORTS[s]}</Link>
          ))}
        </nav>
      </div>

      <div className="mt-4">
        {me ? (
          <Composer draftKey={`thread:${threadId}`} label="Write a post" placeholder="What did you think?" submitLabel="Post" onSubmit={(body, later) => create(body, later, null)} />
        ) : (
          <p className="panel p-4"><Link className="link" href={`/signin?next=${encodeURIComponent(signInNext)}`}>Sign in</Link> to post, vote and reply.</p>
        )}
      </div>

      <div role="status" className="sticky top-18 z-10 flex justify-center">
        {waiting.length > 0 && (
          <button type="button" onClick={showWaiting} disabled={busy} className="btn btn-sm mt-3 rounded-full bg-(--yellow) text-(--on-yellow) shadow-(--shadow-lift)">
            {busy ? 'Loading…' : `Show ${count(waiting.length, 'new post')}`}
          </button>
        )}
      </div>

      {failed ? (
        <p className="mt-6 text-soft">Posts can’t load right now. <button type="button" className="link" onClick={showWaiting}>Try again</button></p>
      ) : posts.length === 0 ? (
        <p className="mt-6 text-soft">No one has posted yet. Go first: what’s the one thing you want to talk about?</p>
      ) : (
        <ul ref={list} className="mt-2 divide-y divide-line">
          {posts.map((p) => <Post key={p.id} post={p} actions={actions} />)}
        </ul>
      )}
      {error && <p role="alert" className="mt-3 font-semibold text-red">{error}</p>}
      {cursor && <button type="button" className="btn btn-quiet mt-4" onClick={more} disabled={busy}>{busy ? 'Loading…' : 'Show more posts'}</button>}
      {posts.length > 0 && <p className="mt-5 hidden text-xs text-soft lg:block">Keyboard: J and K move between posts, R replies.</p>}
    </section>
  );
}

/** What a new post looks like for the moment before the server's own version replaces it. */
function escapeText(body: string) {
  const safe = body.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<p>${safe.replace(/\|\|(.+?)\|\|/gs, '<span class="spoiler" data-spoiler="">$1</span>').replace(/\n/g, '<br>')}</p>`;
}
