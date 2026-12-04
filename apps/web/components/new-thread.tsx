'use client';
import type { Thread } from '@episodic/contracts';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';
import { messageOf, send } from '@/lib/client';
import { CloseIcon } from './icons';

export function NewThread({ showId, slug, signedIn }: { showId: string; slug: string; signedIn: boolean }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const { thread } = await send<{ thread: Thread }>('POST', '/v1/threads', { showId, title: form.get('title'), body: form.get('body') });
      dialog.current?.close();
      router.push(`/shows/${slug}/threads/${thread.id}`);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button type="button" className="btn btn-quiet btn-sm" onClick={() => (signedIn ? dialog.current?.showModal() : router.push(`/signin?next=${encodeURIComponent(`/shows/${slug}`)}`))}>
        Start a thread
      </button>
      <dialog ref={dialog} aria-labelledby={titleId} className="m-auto w-[min(36rem,calc(100vw-2rem))] rounded-[6px] bg-card p-0 text-ink">
        <form onSubmit={submit} className="grid gap-4 p-5">
          <div className="flex items-center justify-between">
            <h2 id={titleId} className="text-xl">Start a thread about the whole show</h2>
            <button type="button" className="icon-btn" aria-label="Close" onClick={() => dialog.current?.close()}><CloseIcon /></button>
          </div>
          <p className="text-sm text-soft">Everyone can read it, wherever they are in the show. Hide spoilers with ||two bars||.</p>
          <label className="grid gap-1.5 text-sm font-semibold">Title<input name="title" required minLength={3} maxLength={140} className="field text-base font-normal" /></label>
          <label className="grid gap-1.5 text-sm font-semibold">Your first post<textarea name="body" required rows={5} maxLength={10_000} className="field text-base font-normal" /></label>
          {error && <p role="alert" className="font-semibold text-red">{error}</p>}
          <button type="submit" className="btn btn-primary justify-self-start" disabled={busy}>{busy ? 'Starting…' : 'Start the thread'}</button>
        </form>
      </dialog>
    </>
  );
}
