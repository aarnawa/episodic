'use client';
import type { Position } from '@episodic/contracts';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { messageOf, send } from '@/lib/client';
import { code } from '@/lib/format';
import { TurnIcon } from './icons';
import { armTurn } from './turned';

/**
 * The back of a card. What it hides isn't on the page at all until the reader turns it over, which
 * is a real link (so it shows in history and can open in a new tab).
 */
export function SpoilerGate({
  what,
  at,
  position,
  showId,
  signedIn,
  revealHref,
  headingLevel = 2,
}: {
  what: string;
  at: Position;
  position: Position | null;
  showId: string;
  signedIn: boolean;
  revealHref: string;
  headingLevel?: 2 | 3;
}) {
  const router = useRouter();
  const [turning, setTurning] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const here = code(at.season, at.episode);
  const Heading = `h${headingLevel}` as 'h2' | 'h3';

  function turn(e: React.MouseEvent) {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    setTurning(true);
    armTurn();
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    setTimeout(() => start(() => router.push(revealHref, { scroll: false })), still ? 0 : 200);
  }
  async function caughtUp() {
    setError(null);
    try {
      await send('PUT', `/v1/progress/${showId}`, at);
      armTurn();
      start(() => router.refresh());
    } catch (err) {
      setError(messageOf(err));
    }
  }

  return (
    <div className="flip" data-turning={turning}>
      <div className="flip-inner card-back rounded-[6px] p-6 sm:p-8">
        <div className="max-w-[46ch] rounded-[6px] bg-(--bar) p-5 on-bar">
          <Heading className="text-2xl">{what} is face down</Heading>
          <p className="mt-2 text-(--on-bar-soft)">
            {position && position.season > 0
              ? `You’re on ${code(position.season, position.episode)}, and this is ${here}. Turn it over only if you don’t mind spoilers.`
              : `It may spoil ${here}. Turn it over if you’ve seen it, or don’t mind.`}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <a href={revealHref} onClick={turn} className="btn bg-(--yellow) text-(--on-yellow) hover:bg-white">
              <TurnIcon /> Turn it over
            </a>
            {signedIn && (
              <button type="button" onClick={caughtUp} disabled={pending} className="btn border-[1.5px] border-white/70 text-white hover:bg-white/10">
                I’ve seen {here}
              </button>
            )}
          </div>
          {error && <p role="alert" className="mt-3 font-semibold text-(--yellow)">{error}</p>}
        </div>
      </div>
    </div>
  );
}
