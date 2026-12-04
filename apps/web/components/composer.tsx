'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { messageOf } from '@/lib/client';

/** Write a post or reply. Drafts stay on this device until they're posted. */
export function Composer({
  draftKey,
  label,
  placeholder,
  submitLabel,
  onSubmit,
  onCancel,
  autoFocus = false,
}: {
  draftKey: string;
  label: string;
  placeholder: string;
  submitLabel: string;
  onSubmit: (body: string, mentionsLater: boolean) => Promise<void>;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const [body, setBody] = useState('');
  const [later, setLater] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = `episodic:draft:${draftKey}`;

  useEffect(() => {
    try {
      const saved = localStorage.getItem(key);
      if (saved) setBody(saved);
    } catch {
      /* Private browsing: drafts just aren't kept. */
    }
  }, [key]);
  useEffect(() => {
    if (autoFocus) box.current?.focus();
  }, [autoFocus]);

  function change(value: string) {
    setBody(value);
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    } catch {
      /* As above. */
    }
  }
  function wrapSpoiler() {
    const el = box.current;
    if (!el) return;
    const { selectionStart: a, selectionEnd: b } = el;
    const picked = body.slice(a, b);
    change(`${body.slice(0, a)}||${picked}||${body.slice(b)}`);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + 2, a + 2 + picked.length);
    });
  }
  async function submit() {
    const text = body.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(text, later);
      change('');
      setLater(false);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label htmlFor={id} className="sr-only">{label}</label>
      <textarea
        id={id}
        ref={box}
        value={body}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') void submit();
          if (e.key === 'Escape' && onCancel) onCancel();
        }}
        rows={3}
        maxLength={10_000}
        placeholder={placeholder}
        aria-describedby={error ? `${id}-error` : undefined}
        className="field field-sizing-content min-h-24 text-base leading-relaxed"
      />
      {error && <p id={`${id}-error`} role="alert" className="mt-1.5 text-sm font-semibold text-red">{error}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="submit" className="btn btn-primary" disabled={busy || !body.trim()}>
          {busy ? 'Posting…' : submitLabel}
        </button>
        {onCancel && <button type="button" className="btn btn-quiet" onClick={onCancel}>Cancel</button>}
        <button type="button" onClick={wrapSpoiler} className="link py-2 text-sm">Hide as spoiler</button>
        <label className="flex min-h-11 items-center gap-2 text-sm text-soft">
          <input type="checkbox" checked={later} onChange={(e) => setLater(e.target.checked)} className="size-5 accent-(--blue-fill)" />
          Talks about later episodes
        </label>
      </div>
    </form>
  );
}
