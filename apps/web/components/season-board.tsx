import type { EpisodeSummary, Position } from '@episodic/contracts';
import Link from 'next/link';
import { average, cardState, code, episodeHref, nextUp, ratingStep } from '@/lib/format';
import { EpisodeCard } from './episode-card';

/** One season's cards in a row, pinned in order. */
export function SeasonBoard({
  slug,
  episodes,
  season,
  progress,
  currentNumber,
}: {
  slug: string;
  episodes: EpisodeSummary[];
  season: number;
  progress: Position | null;
  currentNumber?: number;
}) {
  const next = nextUp(episodes, progress);
  const cards = episodes.filter((e) => e.season === season).sort((a, b) => a.number - b.number);
  return (
    <ol className="grid grid-cols-[repeat(auto-fill,minmax(7.25rem,1fr))] gap-3">
      {cards.map((e) => (
        <li key={e.id}>
          <EpisodeCard slug={slug} episode={e} progress={progress} nextUp={next} current={e.number === currentNumber} />
        </li>
      ))}
    </ol>
  );
}

/**
 * Every season at once: the whole show's ratings as a map. A real table, so a screen reader reads
 * it row by row, and the number is printed in every cell so colour is never the only signal.
 */
export function ShowMap({ slug, episodes, progress }: { slug: string; episodes: EpisodeSummary[]; progress: Position | null }) {
  const regular = episodes.filter((e) => e.season > 0);
  const seasons = [...new Set(regular.map((e) => e.season))].sort((a, b) => a - b);
  const width = Math.max(0, ...regular.map((e) => e.number));
  const byKey = new Map(regular.map((e) => [code(e.season, e.number), e]));
  const next = nextUp(regular, progress);
  if (seasons.length < 2) return null;

  return (
    <section aria-labelledby="map">
      <h2 id="map" className="text-2xl">Every episode</h2>
      <p className="mt-1 text-sm text-soft">Community rating out of 5. Hatched means past where you are, and a ring marks your next one.</p>
      <div className="scroll-x mt-4 pb-2" tabIndex={0} role="region" aria-labelledby="map">
        <table className="border-separate border-spacing-1 text-sm">
          <thead>
            <tr>
              <th scope="col" className="pr-2 text-left font-semibold text-soft">Season</th>
              {Array.from({ length: width }, (_, i) => (
                <th key={i} scope="col" className="code min-w-10 text-soft">E{i + 1}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {seasons.map((s) => (
              <tr key={s}>
                <th scope="row" className="code pr-2 text-left text-base">{s}</th>
                {Array.from({ length: width }, (_, i) => {
                  const e = byKey.get(code(s, i + 1));
                  if (!e) return <td key={i} />;
                  const state = cardState(e, progress, next);
                  const hidden = state === 'facedown' || state === 'next' || state === 'upcoming';
                  const rating = hidden ? null : e.rating.average;
                  const text = { facedown: 'face down', next: 'next up', upcoming: 'not aired', watched: 'watched', open: '' }[state];
                  return (
                    <td key={i} className="p-0">
                      <Link
                        href={episodeHref(slug, s, i + 1)}
                        prefetch={false}
                        title={hidden ? code(s, i + 1) : `${code(s, i + 1)} ${e.name}`}
                        className={`strip code h-9 min-h-0 min-w-10 justify-center rounded-[4px] p-0 hover:outline-2 hover:outline-(--ink) ${state === 'facedown' ? 'card-back' : ''} ${state === 'next' ? 'outline-2 outline-(--ink)' : ''} ${state === 'upcoming' ? 'border-[1.5px] border-dashed border-line-strong !bg-transparent' : ''}`}
                        data-step={ratingStep(rating)}
                      >
                        <span className="sr-only">{code(s, i + 1)} {text} </span>
                        {rating === null ? <span aria-hidden="true">{state === 'open' || state === 'watched' ? '–' : ''}</span> : average(rating)}
                        {rating === null && state === 'open' && <span className="sr-only">no ratings</span>}
                      </Link>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
