import type { EpisodeSummary, Position } from '@episodic/contracts';
import Link from 'next/link';
import { airDate, average, cardState, episodeHref, ratingStep } from '@/lib/format';
import { CheckIcon } from './icons';

/**
 * The index card: it is the episode, the link to it, and its spoiler state.
 * Watched = filled strip and a tick. Next = outlined, title hidden. Past that = face down (hatched,
 * no title, no rating). Not aired = dashed.
 */
export function EpisodeCard({
  slug,
  episode,
  progress,
  nextUp,
  current = false,
}: {
  slug: string;
  episode: EpisodeSummary;
  progress: Position | null;
  nextUp: Position | null;
  current?: boolean;
}) {
  const state = cardState(episode, progress, nextUp);
  const showsRating = state === 'watched' || state === 'open';
  const rating = showsRating ? episode.rating.average : null;

  return (
    <Link
      href={episodeHref(slug, episode.season, episode.number)}
      className={`index-card h-[7.5rem] ${state === 'facedown' ? 'card-back' : ''}`}
      data-state={state}
      aria-current={current ? 'page' : undefined}
      prefetch={false}
    >
      {/* The name is built from what is on the card, so saying what you see works with voice control. */}
      <span className="strip" data-step={ratingStep(rating)}>
        <span className="code text-base"><span className="sr-only">Season {episode.season} </span>E{episode.number}</span>
        {state === 'watched' && <span className="sr-only">, watched</span>}
        {state === 'watched' && rating === null && <CheckIcon size={16} />}
        {rating !== null && (
          <span className="code inline-flex items-center gap-1 text-base">
            {state === 'watched' && <CheckIcon size={14} />}
            <span className="sr-only">, rated </span>{average(rating)}<span className="sr-only"> out of 5, </span>
          </span>
        )}
      </span>
      <span className="flex flex-1 flex-col justify-between gap-1 p-2.5 text-xs">
        {state === 'facedown' ? (
          <span className="mt-auto font-semibold">Face down<span className="sr-only">, because you haven’t watched this far</span></span>
        ) : state === 'next' ? (
          <span className="mt-auto text-sm font-bold">Next up</span>
        ) : (
          <span className="line-clamp-3 leading-snug font-semibold [overflow-wrap:anywhere]">{episode.name}</span>
        )}
        {state === 'upcoming' && <span><span className="sr-only">, airs </span>{airDate(episode.airdate)}</span>}
        {state === 'open' && rating === null && <span className="sr-only">, no ratings yet</span>}
      </span>
    </Link>
  );
}
