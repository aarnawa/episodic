'use client';
import type { RemoteShow, ShowSummary } from '@episodic/contracts';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { messageOf, send } from '@/lib/client';
import { year } from '@/lib/format';
import { CloseIcon, SearchIcon } from './icons';
import { Poster } from './poster';

type Results = { items: ShowSummary[]; remote: RemoteShow[] };

export function SearchButton({ signedIn }: { signedIn: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const show = useCallback(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    setOpen(true);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        show();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [show]);

  return (
    <>
      <button
        type="button"
        onClick={show}
        className="inline-flex min-h-11 items-center gap-2 rounded-[6px] px-2.5 text-(--on-bar-soft) hover:text-white md:min-h-9 md:w-44 md:bg-(--bar-deep) lg:w-72 md:px-3"
        aria-keyshortcuts="Meta+K Control+K"
      >
        <SearchIcon size={20} />
        <span className="sr-only md:not-sr-only md:text-sm">Search shows</span>
        <kbd className="ml-auto hidden font-sans text-xs md:inline" aria-hidden="true">⌘K</kbd>
      </button>
      <dialog
        ref={dialog}
        onClose={() => setOpen(false)}
        onClick={(e) => e.target === dialog.current && dialog.current.close()}
        aria-label="Search shows"
        className="mx-auto mt-[8dvh] mb-auto w-[min(40rem,calc(100vw-1.5rem))] rounded-[6px] bg-card p-0 text-ink"
      >
        {open && <SearchPanel signedIn={signedIn} close={() => dialog.current?.close()} />}
      </dialog>
    </>
  );
}

/** Also the body of /search, for people without JavaScript shortcuts. */
export function SearchPanel({ signedIn, close, initial = '' }: { signedIn: boolean; close?: () => void; initial?: string }) {
  const router = useRouter();
  const listId = useId();
  const [q, setQ] = useState(initial);
  const [results, setResults] = useState<Results | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [importing, setImporting] = useState<number | null>(null);

  useEffect(() => {
    const term = q.trim();
    if (!term) {
      setResults(null);
      return;
    }
    let stale = false;
    const timer = setTimeout(async () => {
      setBusy(true);
      setError(null);
      try {
        const found = await send<Results>('GET', `/v1/search?q=${encodeURIComponent(term)}`);
        if (stale) return;
        setResults(found);
        setActive(0);
      } catch (err) {
        if (!stale) setError(messageOf(err));
      } finally {
        if (!stale) setBusy(false);
      }
    }, 220);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [q]);

  const locals = results?.items ?? [];
  const remotes = results?.remote ?? [];
  const total = locals.length + remotes.length;

  function go(href: string) {
    close?.();
    router.push(href);
  }
  async function addShow(r: RemoteShow) {
    if (!signedIn) return go(`/signin?next=${encodeURIComponent(`/search?q=${q}`)}`);
    setImporting(r.tvmazeId);
    setError(null);
    try {
      const { show } = await send<{ show: ShowSummary }>('POST', '/v1/shows/import', { tvmazeId: r.tvmazeId });
      go(`/shows/${show.slug}`);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setImporting(null);
    }
  }
  function choose(i: number) {
    const local = locals[i];
    if (local) return go(`/shows/${local.slug}`);
    const remote = remotes[i - locals.length];
    if (remote) void addShow(remote);
  }
  function onKey(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!total) return;
      e.preventDefault();
      const next = (active + (e.key === 'ArrowDown' ? 1 : total - 1)) % total;
      setActive(next);
      document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && total) {
      e.preventDefault();
      choose(active);
    }
  }

  return (
    <div>
      <div className="flex items-center gap-2 border-b border-line px-4">
        <SearchIcon className="text-soft" />
        <input
          autoFocus
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKey}
          placeholder="Search for a show"
          aria-label="Search for a show"
          role="combobox"
          aria-expanded={total > 0}
          aria-controls={listId}
          aria-activedescendant={total ? `${listId}-${active}` : undefined}
          autoComplete="off"
          className="min-h-14 w-full bg-transparent text-lg focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
        />
        {close && (
          <button type="button" className="icon-btn" onClick={close} aria-label="Close search">
            <CloseIcon />
          </button>
        )}
      </div>
      <div className="p-2">
        {/* A listbox may only hold options, so it is one only while there are some. */}
        <div id={listId} className="max-h-[60dvh] overflow-y-auto" {...(total > 0 && { role: 'listbox', 'aria-label': 'Shows' })}>
          {locals.map((s, i) => (
            <div
              key={s.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={active === i}
              onMouseMove={() => setActive(i)}
              onClick={() => choose(i)}
              className={`flex cursor-pointer items-center gap-3 rounded-[4px] p-2 ${active === i ? 'bg-tint' : ''}`}
            >
              <Poster url={s.posterUrl} name={s.name} width={36} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-bold">{s.name}</span>
                <span className="block truncate text-sm text-soft">{[year(s.premiered), s.network].filter(Boolean).join(', ')}</span>
              </span>
            </div>
          ))}
          {remotes.map((r, n) => {
            const i = locals.length + n;
            return (
              <div
                key={r.tvmazeId}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={active === i}
                onMouseMove={() => setActive(i)}
                onClick={() => choose(i)}
                className={`flex cursor-pointer items-center gap-3 rounded-[4px] p-2 ${active === i ? 'bg-tint' : ''}`}
              >
                <Poster url={r.posterUrl} name={r.name} width={36} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold">{r.name}</span>
                  <span className="block truncate text-sm text-soft">
                    {[year(r.premiered), r.network, 'not on Episodic yet'].filter(Boolean).join(', ')}
                  </span>
                </span>
                <span className="text-sm font-bold text-blue">
                  {importing === r.tvmazeId ? 'Adding…' : signedIn ? 'Add it' : 'Sign in to add'}
                </span>
              </div>
            );
          })}
        </div>
        <p className="px-2 py-3 text-sm text-soft" aria-live="polite" role="status">
          {error ?? (importing ? 'Bringing in every season and episode. This takes a few seconds.' : busy && !results ? 'Searching…' : results && !total ? `No show called “${q.trim()}”. Check the spelling, or try fewer words.` : !results ? 'Type a show’s name. If it isn’t here yet, you can add it.' : '')}
        </p>
      </div>
    </div>
  );
}
