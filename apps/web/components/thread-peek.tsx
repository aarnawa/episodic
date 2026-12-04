'use client';
import type { LiveMessage, PostNodeView } from '@episodic/contracts';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { count } from '@/lib/format';
import { Avatar, UserName } from './avatar';
import { PostBody } from './post-body';

/** The top of an episode's thread, with a live count of what's arrived since the page loaded. */
export function ThreadPeek({ threadId, title, href, posts, postCount, meId }: { threadId: string; title: string; href: string; posts: PostNodeView[]; postCount: number; meId: string | null }) {
  const [fresh, setFresh] = useState<string[]>([]);
  useEffect(() => {
    const source = new EventSource(`/api/v1/live?threads=${threadId}`);
    source.addEventListener('post.created', (e) => {
      const m = JSON.parse((e as MessageEvent<string>).data) as LiveMessage;
      if (m.kind === 'post.created' && m.authorId !== meId) setFresh((f) => (f.includes(m.postId) ? f : [...f, m.postId]));
    });
    return () => source.close();
  }, [threadId, meId]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xl">{title}</h3>
        <span role="status">
          {fresh.length > 0 && (
            <Link href={`${href}?sort=new#thread`} className="rounded-full bg-(--yellow) px-2.5 py-1 text-sm font-bold text-(--on-yellow)">
              {fresh.length} new
            </Link>
          )}
        </span>
      </div>
      {posts.length > 0 ? (
        <ul className="mt-1 divide-y divide-line">
          {posts.map((p) => (
            <li key={p.id} className="flex gap-3 py-3">
              <Avatar user={p.author} size={30} />
              <div className="min-w-0 flex-1 text-sm">
                <p><UserName user={p.author} /></p>
                <div className="peek"><PostBody html={p.html} /></div>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-soft">No one has posted yet. Yours would open the thread.</p>
      )}
      <p className="mt-auto pt-3">
        <Link href={`${href}#thread`} className="link">{postCount > posts.length ? `Read all ${count(postCount + fresh.length, 'post')}` : 'Open the thread'}</Link>
      </p>
    </div>
  );
}
