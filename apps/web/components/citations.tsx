'use client';
import type { PostView, ReviewView } from '@episodic/contracts';
import { useId, useRef, useState } from 'react';
import { messageOf, send } from '@/lib/client';
import { CloseIcon, Stars } from './icons';

export interface Cite {
  id: string;
  kind: 'post' | 'review';
}

/** The posts and reviews one claim rests on, opened in place. */
export function Citations({ cites }: { cites: Cite[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [data, setData] = useState<{ posts: PostView[]; reviews: ReviewView[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (cites.length === 0) return null;

  async function open() {
    dialog.current?.showModal();
    if (data) return;
    setError(null);
    try {
      const ids = cites.map((c) => `${c.kind}:${c.id}`).join(',');
      setData(await send('GET', `/v1/citations?ids=${encodeURIComponent(ids)}`));
    } catch (err) {
      setError(messageOf(err));
    }
  }

  const label = cites.length === 1 ? '1 source' : `${cites.length} sources`;
  return (
    <>
      <button type="button" onClick={open} className="link inline-block py-0.5 text-xs whitespace-nowrap">
        {label}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClick={(e) => e.target === dialog.current && dialog.current.close()}
        className="m-auto max-h-[80dvh] w-[min(36rem,calc(100vw-2rem))] overflow-y-auto rounded-[6px] bg-card p-0 text-ink"
      >
        <div className="sticky top-0 flex items-center justify-between border-b border-line bg-card px-5 py-3">
          <h2 id={titleId} className="text-xl">What this is based on</h2>
          <button type="button" className="icon-btn" onClick={() => dialog.current?.close()} aria-label="Close">
            <CloseIcon />
          </button>
        </div>
        <div className="grid gap-5 p-5" aria-live="polite">
          {error && <p className="text-red">{error}</p>}
          {!data && !error && (
            <>
              <span className="skeleton h-4 w-3/4" />
              <span className="skeleton h-4 w-full" />
              <span className="sr-only">Loading sources</span>
            </>
          )}
          {data?.posts.map((p) => (
            <blockquote key={p.id}>
              <p className="mb-1 text-sm font-bold">{p.author.displayName}</p>
              <div className="post-body" dangerouslySetInnerHTML={{ __html: p.html }} />
              <p className="mt-1.5 text-sm">
                <a className="link" href={`#post-${p.id}`} onClick={() => dialog.current?.close()}>Go to this post</a>
              </p>
            </blockquote>
          ))}
          {data?.reviews.map((r) => (
            <blockquote key={r.id}>
              <p className="mb-1 flex items-center gap-2 text-sm font-bold">
                {r.author.displayName} {r.rating !== null && <Stars rating={r.rating} size={14} />}
              </p>
              <p className="post-body">{r.review}</p>
            </blockquote>
          ))}
          {data && data.posts.length + data.reviews.length === 0 && (
            <p className="text-soft">The posts behind this were removed by their authors.</p>
          )}
        </div>
      </dialog>
    </>
  );
}
