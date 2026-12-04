import { comparePosition, type ShowPage } from '@episodic/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { cache, Suspense } from 'react';
import { Avatar, UserName } from '@/components/avatar';
import { Degraded } from '@/components/degraded';
import { FeaturedCard, FeaturedRoom, FeaturedSkeleton } from '@/components/featured';
import { Stars } from '@/components/icons';
import { NewThread } from '@/components/new-thread';
import { OverviewCard } from '@/components/overview';
import { Poster } from '@/components/poster';
import { ProgressPicker } from '@/components/progress-picker';
import { SeasonBoard, ShowMap } from '@/components/season-board';
import { SpoilerGate } from '@/components/spoiler-gate';
import { ThreadRow } from '@/components/thread-list';
import { Turned } from '@/components/turned';
import { get, getSession } from '@/lib/api';
import { airDate, ago, average, code, count, episodeHref, nextUp, year } from '@/lib/format';

const load = cache((slug: string) => get<ShowPage>(`/v1/pages/show/${encodeURIComponent(slug)}`));

export async function generateMetadata({ params }: PageProps<'/shows/[show]'>): Promise<Metadata> {
  const { show } = await load((await params).show);
  return { title: show.name, description: `What people think of ${show.name}, episode by episode.` };
}

export default async function ShowPageView({ params, searchParams }: PageProps<'/shows/[show]'>) {
  const [{ show: slug }, query] = await Promise.all([params, searchParams]);
  const [page, me] = await Promise.all([load(slug), getSession()]);
  const { show, episodes, progress } = page;
  const base = `/shows/${show.slug}`;

  const seasons = show.seasons.filter((s) => s.episodeCount > 0);
  const next = nextUp(episodes, progress);
  const asked = Number(query.season);
  const season = seasons.some((s) => s.number === asked)
    ? asked
    : (next?.season ?? progress?.season ?? show.latestEpisode?.season ?? seasons.at(-1)?.number ?? 1);

  const overview = page.overview;
  const through = overview?.overview?.through ?? null;
  const locked = through !== null && (!progress || comparePosition(progress, through) < 0);
  const revealed = query.reveal === '1';
  const latest = show.latestEpisode;
  const featured = next ?? (latest ? { season: latest.season, episode: latest.number } : null);

  return (
    <>
      <Degraded parts={page.degraded} />
      <header className="flex items-end gap-5 sm:gap-7">
        <Poster url={show.posterUrl} name={show.name} width={104} eager className="max-sm:!h-[7.3rem] max-sm:!w-[5.2rem]" />
        <div className="min-w-0 flex-1">
          <h1 className="text-3xl sm:text-4xl">{show.name}</h1>
          <p className="mt-2 text-soft">{[show.network, year(show.premiered), show.genres.slice(0, 3).join(', '), show.status === 'Ended' ? 'Ended' : null].filter(Boolean).join(', ')}</p>
        </div>
        {show.rating.average !== null && (
          <p className="hidden text-right sm:block">
            <span className="code block text-4xl">{average(show.rating.average)}</span>
            <span className="text-sm text-soft">{count(show.rating.count, 'rating')}</span>
          </p>
        )}
      </header>

      <div className="mt-8 grid grid-cols-1 gap-x-12 gap-y-12 lg:grid-cols-[minmax(0,1fr)_26rem] lg:grid-rows-[auto_1fr]">
        {featured && (
          <Suspense fallback={<FeaturedSkeleton />}>
            <FeaturedCard show={show} at={featured} me={me} />
          </Suspense>
        )}

        <aside className="grid grid-cols-1 content-start gap-8 lg:row-span-2">
          {featured && (
            <Suspense fallback={null}>
              <FeaturedRoom show={show} at={featured} />
            </Suspense>
          )}
          {overview && locked && !revealed && through ? (
            <SpoilerGate
              what="The show overview"
              at={through}
              position={progress}
              showId={show.id}
              signedIn={!!me}
              revealHref={`${base}?${new URLSearchParams({ ...(query.season ? { season: String(query.season) } : {}), reveal: '1' })}`}
            />
          ) : overview ? (
            <Turned>
              <OverviewCard status={overview} title={`The room on ${show.name}`} id="show-overview" />
            </Turned>
          ) : null}
          {me && <ProgressPicker showId={show.id} episodes={episodes.map((e) => ({ season: e.season, number: e.number, aired: e.aired }))} progress={progress} />}
          {show.summary && (
            <section aria-labelledby="about">
              <h2 id="about" className="text-xl">About the show</h2>
              <p className="mt-2 max-w-[68ch]">{show.summary}</p>
              <p className="mt-2 text-sm"><a className="link" href={show.sourceUrl} rel="noopener">See it on TVmaze</a></p>
            </section>
          )}
        </aside>

        <div className="grid min-w-0 grid-cols-1 content-start gap-12">
          <section aria-labelledby="board">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h2 id="board" className="text-2xl">Season {season}</h2>
              {latest && (
                <p className="text-sm text-soft">
                  Latest is <Link className="link" href={episodeHref(show.slug, latest.season, latest.number)}>{code(latest.season, latest.number)}</Link>
                  {show.nextEpisode && <>. {code(show.nextEpisode.season, show.nextEpisode.number)} airs {airDate(show.nextEpisode.airstamp?.slice(0, 10) ?? null)}</>}
                </p>
              )}
            </div>
            {seasons.length > 1 && (
              <nav aria-label="Seasons" className="scroll-x mt-3 flex gap-1 pb-1">
                {seasons.map((s) => (
                  <Link key={s.number} href={`${base}?season=${s.number}#board`} scroll={false} className="tab code" aria-current={s.number === season ? 'page' : undefined}>
                    {s.number === 0 ? 'Specials' : `S${s.number}`}
                  </Link>
                ))}
              </nav>
            )}
            <div className="mt-4"><SeasonBoard slug={show.slug} episodes={episodes} season={season} progress={progress} /></div>
          </section>

          <ShowMap slug={show.slug} episodes={episodes} progress={progress} />

          <section aria-labelledby="threads">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="threads" className="text-2xl">Threads</h2>
              <NewThread showId={show.id} slug={show.slug} signedIn={!!me} />
            </div>
            {page.threads.length > 0 ? (
              <ul className="mt-2">{page.threads.map((t) => <ThreadRow key={t.id} slug={show.slug} thread={t} />)}</ul>
            ) : (
              <p className="mt-2 text-soft">No one has posted yet. Open an episode, or start a thread about the whole show.</p>
            )}
          </section>

          {page.reviews.length > 0 && (
            <section aria-labelledby="reviews">
              <h2 id="reviews" className="text-2xl">Reviews</h2>
              <ul className="mt-2">
                {page.reviews.map((r) => {
                  const ahead = !progress || comparePosition(progress, { season: r.season, episode: r.episode }) < 0;
                  const hide = ahead || r.reviewHasSpoilers;
                  return (
                    <li key={r.id} className="flex gap-3 border-b border-line py-4 last:border-0">
                      <Avatar user={r.author} size={36} />
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-x-2 text-sm">
                          <UserName user={r.author} /> on{' '}
                          <Link className="link" href={episodeHref(show.slug, r.season, r.episode)}>{code(r.season, r.episode)}</Link>
                          {r.rating !== null && <Stars rating={r.rating} size={14} />}
                        </p>
                        {r.review && (hide ? (
                          <details className="mt-1">
                            <summary className="link w-fit py-1 text-sm">Show this review of {code(r.season, r.episode)}</summary>
                            <p className="post-body mt-1 whitespace-pre-line">{r.review}</p>
                          </details>
                        ) : (
                          <p className="post-body mt-1 whitespace-pre-line">{r.review}</p>
                        ))}
                        <p className="mt-1 text-xs text-soft"><time dateTime={r.createdAt} suppressHydrationWarning>{ago(r.createdAt)}</time></p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
