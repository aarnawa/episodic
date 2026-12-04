import type { EpisodePage, PostNodeView } from '@episodic/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { cache } from 'react';
import { Degraded } from '@/components/degraded';
import { Histogram } from '@/components/histogram';
import { LiveOverview } from '@/components/live-overview';
import { LogCard } from '@/components/log-card';
import { OverviewCard } from '@/components/overview';
import { SeasonBoard } from '@/components/season-board';
import { SpoilerGate } from '@/components/spoiler-gate';
import { ThreadView } from '@/components/thread-view';
import { Turned } from '@/components/turned';
import { get, getSession } from '@/lib/api';
import { airDate, cardTone, code, episodeHref } from '@/lib/format';

type Props = PageProps<'/shows/[show]/[season]/[episode]'>;
const load = cache((show: string, season: string, episode: string) =>
  get<EpisodePage>(`/v1/pages/episode/${encodeURIComponent(show)}/${encodeURIComponent(season)}/${encodeURIComponent(episode)}`),
);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const p = await params;
  const { show, episode } = await load(p.show, p.season, p.episode);
  return {
    title: `${show.name} ${code(episode.season, episode.number)}`,
    description: `Rate ${show.name} ${code(episode.season, episode.number)} and read what people thought, spoiler-safe.`,
  };
}

export default async function EpisodePageView({ params, searchParams }: Props) {
  const [p, query] = await Promise.all([params, searchParams]);
  const [page, me] = await Promise.all([load(p.show, p.season, p.episode), getSession()]);
  const { show, episode, thread, overview, spoiler } = page;
  const href = episodeHref(show.slug, episode.season, episode.number);
  const at = { season: episode.season, episode: episode.number };
  const here = code(episode.season, episode.number);
  const revealed = query.reveal === '1';
  const open = !spoiler.locked || revealed;
  // Behind = we know where they are and it's earlier than this. Then even the title is a spoiler.
  const behind = spoiler.locked && spoiler.position !== null && !revealed;

  const sort = query.sort === 'new' || query.sort === 'controversial' ? query.sort : 'top';
  const posts =
    open && thread && episode.aired
      ? await get<{ items: PostNodeView[]; nextCursor: string | null }>(`/v1/threads/${thread.id}/posts?sort=${sort}&limit=30`).catch(() => null)
      : null;

  const ordered = [...page.seasonEpisodes].sort((a, b) => a.number - b.number);
  const index = ordered.findIndex((e) => e.id === episode.id);
  const around = [ordered[index - 1], ordered[index + 1]] as const;

  return (
    <>
      <Degraded parts={page.degraded} />
      <header>
        <nav aria-label="Breadcrumb" className="text-sm">
          <Link className="link" href={`/shows/${show.slug}?season=${episode.season}`}>{show.name}, season {episode.season}</Link>
        </nav>
        <h1 className="mt-2 text-3xl sm:text-4xl">
          <span className="code whitespace-nowrap">{here}</span> {behind ? <span className="text-soft">Title hidden</span> : episode.name}
        </h1>
        <p className="mt-2 text-soft">
          {episode.aired ? 'Aired' : 'Airs'} {airDate(episode.airdate)}
          {show.network && <> on {show.network}</>}
          {episode.runtime && <>, {episode.runtime} minutes</>}
        </p>
      </header>

      <div className="mt-7 grid grid-cols-1 gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_26rem] lg:grid-rows-[auto_1fr]">
        <div className="grid min-w-0 grid-cols-1 content-start gap-10">
          <LogCard
            show={{ id: show.id, slug: show.slug, name: show.name }}
            episode={{ id: episode.id, season: episode.season, number: episode.number, aired: episode.aired, airdate: episode.airdate }}
            still={open ? episode.stillUrl : null}
            tone={cardTone(episode, open)}
            logs={page.me?.logs ?? []}
            signedIn={!!me}
          />
        </div>

        <aside className="grid grid-cols-1 content-start gap-9 lg:row-span-2">
          {open ? (
            <Turned>
              <OverviewCard status={overview} title={`The room on ${here}`} />
              <LiveOverview showId={show.id} season={episode.season} episode={episode.number} />
            </Turned>
          ) : (
            <p className="rounded-[6px] border-[1.5px] border-dashed border-line-strong p-5 text-sm text-soft">
              The overview and ratings for {here} come face up together with the thread.
            </p>
          )}
          {open && (
            <section aria-labelledby="ratings">
              <h2 id="ratings" className="mb-2 text-xl">Ratings</h2>
              <Histogram counts={episode.histogram} average={episode.rating.average} label={`Ratings for ${show.name} ${here}`} />
            </section>
          )}
          <nav aria-label="Nearby episodes" className="flex justify-between gap-4 text-sm">
            {around[0] ? <Link className="link" href={episodeHref(show.slug, around[0].season, around[0].number)}>Back to {code(around[0].season, around[0].number)}</Link> : <span />}
            {around[1] && <Link className="link" href={episodeHref(show.slug, around[1].season, around[1].number)}>On to {code(around[1].season, around[1].number)}</Link>}
          </nav>
        </aside>

        <div className="grid min-w-0 grid-cols-1 content-start gap-12" id="thread">
          {!episode.aired ? (
            <section>
              <h2 className="text-2xl">The thread opens when it airs</h2>
              <p className="mt-2 text-soft">Come back {airDate(episode.airdate)}.</p>
            </section>
          ) : !open ? (
            <SpoilerGate what={`The ${here} thread`} at={at} position={spoiler.position} showId={show.id} signedIn={!!me} revealHref={`${href}?reveal=1#thread`} />
          ) : thread ? (
            <Turned>
              <ThreadView
                key={`${thread.id}-${sort}`}
                threadId={thread.id}
                heading={`${here} thread`}
                postCount={thread.postCount}
                initial={posts?.items ?? null}
                initialCursor={posts?.nextCursor ?? null}
                sort={sort}
                base={`${href}?${revealed ? 'reveal=1&' : ''}`}
                me={me ? { id: me.id, handle: me.handle, displayName: me.displayName, avatarHue: me.avatarHue } : null}
                signInNext={href}
              />
            </Turned>
          ) : (
            <section>
              <h2 className="text-2xl">{here} thread</h2>
              <p className="mt-2 text-soft">The thread can’t load right now. Refresh in a minute.</p>
            </section>
          )}

          <section aria-labelledby="season">
            <h2 id="season" className="mb-4 text-2xl">Season {episode.season}</h2>
            <SeasonBoard slug={show.slug} episodes={page.seasonEpisodes} season={episode.season} progress={spoiler.position} currentNumber={episode.number} />
          </section>
        </div>
      </div>
    </>
  );
}
