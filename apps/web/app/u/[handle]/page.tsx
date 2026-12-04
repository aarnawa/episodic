import type { UserPage } from '@episodic/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { cache } from 'react';
import { Avatar } from '@/components/avatar';
import { Degraded } from '@/components/degraded';
import { FollowButton } from '@/components/follow-button';
import { Histogram } from '@/components/histogram';
import { HeartIcon, Stars } from '@/components/icons';
import { get, getSession } from '@/lib/api';
import { code, count, episodeHref } from '@/lib/format';

const load = cache((handle: string) => get<UserPage>(`/v1/pages/user/${encodeURIComponent(handle)}`));

export async function generateMetadata({ params }: PageProps<'/u/[handle]'>): Promise<Metadata> {
  const { user } = await load((await params).handle);
  return { title: `${user.displayName}’s diary` };
}

export default async function Profile({ params }: PageProps<'/u/[handle]'>) {
  const [page, me] = await Promise.all([load((await params).handle), getSession()]);
  const { user, stats, diary } = page;
  const mine = me?.id === user.id;

  const months = new Map<string, typeof diary>();
  for (const entry of diary) {
    const key = entry.watchedOn.slice(0, 7);
    months.set(key, [...(months.get(key) ?? []), entry]);
  }
  const rated = stats.ratings.reduce((a, b) => a + b, 0);
  const mean = rated ? stats.ratings.reduce((sum, n, i) => sum + n * (i + 1), 0) / rated : null;
  // Someone else's diary may be ahead of the reader, so its review text opens on request.
  const hours = Math.round(stats.minutes / 60);

  return (
    <>
      <Degraded parts={page.degraded} />
      <header className="flex flex-wrap items-center gap-5">
        <Avatar user={user} size={84} />
        <div className="min-w-0 flex-1">
          <h1 className="text-3xl sm:text-4xl">{user.displayName}</h1>
          <p className="mt-1 text-soft">@{user.handle}, {count(user.followers, 'follower')}, following {user.following}</p>
          {user.bio && <p className="mt-2 max-w-[60ch]">{user.bio}</p>}
        </div>
        {!mine && me && <FollowButton userId={user.id} following={user.isFollowing} name={user.displayName} />}
      </header>

      <div className="mt-10 grid grid-cols-1 gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section aria-labelledby="diary" className="min-w-0">
          <h2 id="diary" className="text-2xl">Diary</h2>
          {diary.length === 0 ? (
            <p className="mt-3 text-soft">{mine ? 'Nothing here yet. Log an episode and it lands in your diary.' : 'Nothing logged yet.'}</p>
          ) : (
            [...months].map(([month, entries]) => (
              <div key={month} className="mt-6">
                <h3 className="text-lg">
                  {new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`))}
                </h3>
                <ol className="mt-1">
                  {entries.map((e) => (
                    <li key={e.id} className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-start gap-x-3 border-b border-line py-3">
                      <span className="code text-xl leading-tight text-soft">{Number(e.watchedOn.slice(8))}</span>
                      <span className="min-w-0">
                        {e.show ? (
                          <Link href={episodeHref(e.show.slug, e.season, e.episode)} className="font-bold hover:underline">
                            {e.show.name} <span className="code">{code(e.season, e.episode)}</span>
                          </Link>
                        ) : (
                          <span className="code">{code(e.season, e.episode)}</span>
                        )}
                        {mine && e.episodeName && <span className="block text-sm text-soft">{e.episodeName}</span>}
                        {e.rewatch && <span className="block text-sm text-soft">Watched again</span>}
                        {e.review && (mine ? (
                          <span className="post-body mt-1 block whitespace-pre-line">{e.review}</span>
                        ) : (
                          <details className="mt-1">
                            <summary className="link w-fit py-1 text-sm">Read the review of {code(e.season, e.episode)}</summary>
                            <p className="post-body mt-1 whitespace-pre-line">{e.review}</p>
                          </details>
                        ))}
                      </span>
                      <span className="flex items-center gap-2 pt-1">
                        {e.liked && <span className="text-red"><HeartIcon size={16} filled /><span className="sr-only">Liked</span></span>}
                        {e.rating !== null && <Stars rating={e.rating} size={16} />}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            ))
          )}
        </section>
        <aside className="grid grid-cols-1 content-start gap-8">
          <section aria-labelledby="numbers">
            <h2 id="numbers" className="text-xl">So far</h2>
            <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
              {([['Episodes', stats.episodes], ['Shows', stats.shows], ['Hours', hours], ['Reviews', stats.reviews]] as const).map(([k, v]) => (
                <div key={k} className="flex items-baseline justify-between border-b border-line pb-2"><dt className="text-soft">{k}</dt><dd className="code text-xl">{v.toLocaleString('en')}</dd></div>
              ))}
            </dl>
          </section>
          <section aria-labelledby="spread">
            <h2 id="spread" className="mb-2 text-xl">{mine ? 'How you rate' : `How ${user.displayName} rates`}</h2>
            <Histogram counts={stats.ratings} average={mean} label={`Ratings given by ${user.displayName}`} />
          </section>
        </aside>
      </div>
    </>
  );
}
