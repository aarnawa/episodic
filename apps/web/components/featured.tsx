import type { EpisodePage, Me, PostNodeView, Position, ShowSummary } from '@episodic/contracts';
import Link from 'next/link';
import { cache } from 'react';
import { get } from '@/lib/api';
import { airDate, cardTone, code, count, episodeHref } from '@/lib/format';
import { Histogram } from './histogram';
import { TurnIcon } from './icons';
import { LogCard } from './log-card';
import { OverviewCard } from './overview';
import { ThreadPeek } from './thread-peek';
import { Turned } from './turned';

const load = cache((slug: string, season: number, number: number) =>
  get<EpisodePage>(`/v1/pages/episode/${encodeURIComponent(slug)}/${season}/${number}`).catch(() => null),
);
type Props = { show: Pick<ShowSummary, 'id' | 'slug' | 'name'>; at: Position; me: Me | null };

/** The episode to talk about now, lifted off the board: the reader's next one, or the latest. */
export async function FeaturedCard({ show, at, me }: Props) {
  const page = await load(show.slug, at.season, at.episode);
  if (!page) return null;
  const { episode, thread, spoiler } = page;
  const here = code(at.season, at.episode);
  const href = episodeHref(show.slug, at.season, at.episode);
  const open = !spoiler.locked;
  const nextUp = spoiler.locked && spoiler.position !== null;
  const posts =
    open && thread
      ? await get<{ items: PostNodeView[] }>(`/v1/threads/${thread.id}/posts?sort=top&limit=8`)
          .then((r) => r.items.filter((p) => p.state === 'visible' && !p.mentionsLater).slice(0, 2))
          .catch(() => [])
      : [];

  return (
    <LogCard
      show={show}
      episode={{ id: episode.id, season: episode.season, number: episode.number, aired: episode.aired, airdate: episode.airdate }}
      still={null}
      tone={cardTone(episode, open)}
      logs={page.me?.logs ?? []}
      signedIn={!!me}
      signInNext={`/shows/${show.slug}`}
      intro={
        <p className="mb-4">
          <Link href={href} className="text-lg font-bold hover:underline">{nextUp ? `Open ${here}` : episode.name}</Link>
          <span className="block text-sm text-soft">
            {nextUp ? 'Next up for you. ' : ''}Aired {airDate(episode.airdate)}{episode.runtime ? `, ${episode.runtime} minutes` : ''}
          </span>
        </p>
      }
      threadHref={`${href}#thread`}
      aside={
        open && thread ? (
          <div className="h-full border-line p-5 max-lg:border-t sm:p-6 lg:border-l">
            <Turned><ThreadPeek threadId={thread.id} title={`${here} thread`} href={href} posts={posts} postCount={thread.postCount} meId={me?.id ?? null} /></Turned>
          </div>
        ) : thread ? (
          <div className="card-back flex h-full items-center p-5 sm:p-6">
            <div className="rounded-[6px] bg-(--bar) p-4 on-bar">
              <h3 className="text-xl">The {here} thread is face down</h3>
              <p className="mt-1.5 text-sm text-(--on-bar-soft)">
                {thread.postCount > 0 ? `${count(thread.postCount, 'post')} inside. ` : ''}{me ? `It turns over when you log ${here}.` : `Turn it over if you’ve seen ${here}.`}
              </p>
              <Link href={`${href}?reveal=1#thread`} className="btn btn-sm mt-3 bg-(--yellow) text-(--on-yellow) hover:bg-white"><TurnIcon size={18} /> Turn it over</Link>
            </div>
          </div>
        ) : null
      }
    />
  );
}

/** What the room made of that episode. Only for readers who have seen it. */
export async function FeaturedRoom({ show, at }: Omit<Props, 'me'>) {
  const page = await load(show.slug, at.season, at.episode);
  if (!page || page.spoiler.locked) return null;
  const here = code(at.season, at.episode);
  return (
    <>
      {page.overview?.overview && <OverviewCard status={page.overview} title={`The room on ${here}`} id="episode-overview" />}
      <section aria-labelledby="featured-ratings">
        <h2 id="featured-ratings" className="mb-2 text-xl">Ratings for {here}</h2>
        <Histogram counts={page.episode.histogram} average={page.episode.rating.average} label={`Ratings for ${show.name} ${here}`} />
      </section>
    </>
  );
}

export const FeaturedSkeleton = () => (
  <div aria-busy="true"><span className="sr-only" role="status">Loading the latest episode</span><span className="skeleton block h-64" /></div>
);
