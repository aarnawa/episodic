'use client';
import { useEffect, useRef } from 'react';

/**
 * A post's text (already sanitised by the server). Spoiler tags open on click, Enter or Space.
 * Until then the hidden words are out of reach of screen readers, find-in-page and copying too.
 */
export function PostBody({ html }: { html: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const tags = ref.current?.querySelectorAll<HTMLElement>('[data-spoiler]') ?? [];
    for (const t of tags) {
      t.tabIndex = 0;
      t.setAttribute('role', 'button');
      if (t.firstElementChild?.classList.contains('spoiler-words')) continue;
      const words = document.createElement('span');
      words.className = 'spoiler-words';
      words.append(...t.childNodes);
      const hint = document.createElement('span');
      hint.className = 'sr-only';
      hint.textContent = 'Spoiler. Press to show.';
      t.append(words, hint);
    }
  }, [html]);

  function toggle(target: EventTarget, e: React.SyntheticEvent) {
    const tag = (target as HTMLElement).closest<HTMLElement>('[data-spoiler]');
    if (!tag || tag.dataset.shown === 'true') return;
    e.preventDefault();
    tag.dataset.shown = 'true';
    tag.querySelector('.sr-only')?.remove();
    tag.removeAttribute('role');
  }
  return (
    <div
      ref={ref}
      className="post-body"
      onClick={(e) => toggle(e.target, e)}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && toggle(e.target, e)}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
