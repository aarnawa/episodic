import type { HomePage } from '@episodic/contracts';
import Link from 'next/link';
import { Degraded } from '@/components/degraded';
import { FeedItem } from '@/components/feed';
import { Poster } from '@/components/poster';
import { ThreadRow } from '@/components/thread-list';
import { TonightLead, TonightSmall } from '@/components/tonight-card';
import { get, getSession } from '@/lib/api';
import { code, episodeHref } from '@/lib/format';

export default async function Tonight() {
  const [home, me] = await Promise.all([get<HomePage>('/v1/pages/home'), getSession()]);
  const [lead, ...rest] = home.tonight;

  return (
    <>
      <Degraded parts={home.degraded} />
      <div className="grid grid-cols-1 gap-x-12 gap-y-12 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="grid grid-cols-1 content-start gap-12">
          <section aria-labelledby="tonight">
            <h1 id="tonight" className="mb-5 text-4xl">Tonight</h1>
            {lead ? (
              <TonightLead item={lead} />
            ) : (
              <div className="rounded-[6px] border-[1.5px] border-dashed border-line-strong p-6">
                <h2 className="text-2xl">Nothing aired in the last few days</h2>
                <p className="mt-2 max-w-[60ch] text-soft">
                  {me ? 'When a show on Episodic airs, its card lands here. Until then, see what people are still talking about.' : 'Find a show you watch, and its next episode lands here the moment it airs.'}
                </p>
                <Link href="/shows" className="btn btn-primary mt-4">Browse shows</Link>
              </div>
            )}
            {rest.length > 0 && (
              <ul className="mt-6 grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-4">
                {rest.map((item) => (
                  <li key={item.episode.id} className="grid"><TonightSmall item={item} /></li>
                ))}
              </ul>
            )}
          </section>

          {home.continueWatching.length > 0 && (
            <section aria-labelledby="continue">
              <h2 id="continue" className="mb-4 text-2xl">Pick up where you left off</h2>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-4">
                {home.continueWatching.map(({ show, progress, next }) => (
                  <li key={show.id}>
                    <Link
                      href={next ? episodeHref(show.slug, next.season, next.number) : `/shows/${show.slug}`}
                      className="panel flex gap-4 p-3 hover:bg-tint"
                    >
                      <Poster url={show.posterUrl} name={show.name} width={56} />
                      <span className="min-w-0 flex-1 self-center">
                        <span className="block truncate font-bold">{show.name}</span>
                        <span className="block text-sm text-soft">
                          {next?.aired ? <>Next up: <span className="code text-ink">{code(next.season, next.number)}</span></> : `You’re caught up at ${code(progress.season, progress.episode)}`}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section aria-labelledby="talked">
            <h2 id="talked" className="mb-2 text-2xl">Being talked about</h2>
            {home.trending.length > 0 ? (
              <ul>
                {home.trending.map((t) => (
                  <ThreadRow key={t.thread.id} slug={t.show.slug} thread={t.thread} showName={t.show.name} recent={t.recentPosts} />
                ))}
              </ul>
            ) : (
              <p className="text-soft">It’s quiet right now. Pick an episode and post first.</p>
            )}
          </section>
        </div>

        <aside aria-labelledby="friends" className="content-start">
          <h2 id="friends" className="mb-2 text-2xl">{me ? 'Your friends' : 'New here?'}</h2>
          {!me ? (
            <div className="panel p-5">
              <p>Log what you watch, and Episodic keeps everything past that point face down: threads, overviews and ratings.</p>
              <div className="mt-4 flex flex-wrap gap-3">
                <Link href="/signup" className="btn btn-primary">Create an account</Link>
                <Link href="/signin" className="btn btn-quiet">Sign in</Link>
              </div>
            </div>
          ) : home.feed.length > 0 ? (
            <ul>{home.feed.map((f) => <FeedItem key={f.id} item={f} />)}</ul>
          ) : (
            <p className="text-soft">Follow people from their posts, and what they watch shows up here.</p>
          )}
        </aside>
      </div>
    </>
  );
}
