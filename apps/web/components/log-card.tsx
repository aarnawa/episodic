'use client';
import type { LogEntry } from '@episodic/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type ReactNode } from 'react';
import { messageOf, send } from '@/lib/client';
import { airDate, code } from '@/lib/format';
import { CheckIcon, HeartIcon, Stars } from './icons';
import { RatingInput } from './rating-input';
import { armTurn } from './turned';

interface Props {
  show: { id: string; slug: string; name: string };
  episode: { id: string; season: number; number: number; aired: boolean; airdate: string | null };
  still: string | null;
  logs: LogEntry[];
  signedIn: boolean;
  /** Shown above the form. */
  intro?: ReactNode;
  /** Takes the place of the still: the thread beside the card. */
  aside?: ReactNode;
  /** Colours the header strip: just aired, or how the community rated it. Only once it's face up. */
  tone?: 'tonight' | 0 | 1 | 2 | 3 | 4 | 5;
  signInNext?: string;
  threadHref?: string;
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** The episode's card, lifted off the board: rate it, log it, done. Details are one tap away. */
export function LogCard({ show, episode, still, logs, signedIn, intro, aside, tone = 0, signInNext, threadHref = '#thread' }: Props) {
  const router = useRouter();
  const [rating, setRating] = useState(0);
  const [liked, setLiked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [again, setAgain] = useState(false);
  const [, start] = useTransition();
  const here = code(episode.season, episode.number);
  const last = logs[0];
  const showForm = !last || again;

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const review = String(form.get('review') ?? '').trim();
    setBusy(true);
    setError(null);
    try {
      await send('POST', '/v1/logs', {
        showId: show.id,
        episodeId: episode.id,
        season: episode.season,
        episode: episode.number,
        rating: rating || null,
        liked,
        rewatch: !!last,
        watchedOn: String(form.get('watchedOn') || today()),
        review: review || null,
        reviewHasSpoilers: form.get('spoilers') === 'on',
      });
      armTurn();
      setAgain(false);
      setRating(0);
      setLiked(false);
      start(() => router.refresh());
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }
  async function undo(id: string) {
    setBusy(true);
    setError(null);
    try {
      await send('DELETE', `/v1/logs/${id}`);
      start(() => router.refresh());
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="log" aria-labelledby="log-title" className="index-card lifted scroll-mt-20">
      <div className="strip px-5 py-2.5 sm:px-6" data-tone={tone === 'tonight' ? tone : undefined} data-step={tone === 'tonight' ? undefined : tone}>
        <h2 id="log-title" className="text-xl">
          {!episode.aired ? `${here} hasn’t aired yet` : last && !again ? `You watched ${here}` : `How was ${here}?`}
        </h2>
        {last && !again && <CheckIcon size={22} />}
      </div>
      <div className={aside ? 'grid grid-cols-1 lg:grid-cols-2' : 'grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto]'}>
        <div className="p-5 sm:p-6">
          {intro}
          {!episode.aired ? (
            <p className="text-soft">Come back {airDate(episode.airdate)} to rate it and talk about it.</p>
          ) : !signedIn ? (
            <>
              <p>Sign in to rate it, keep a diary, and have everything past it stay face down.</p>
              <Link href={`/signin?next=${encodeURIComponent(signInNext ?? `/shows/${show.slug}/${episode.season}/${episode.number}`)}`} className="btn btn-primary mt-4">
                Sign in to rate it
              </Link>
            </>
          ) : showForm ? (
            <form onSubmit={save}>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
                <RatingInput value={rating} onChange={setRating} label={`Your rating for ${show.name} ${here}`} />
                <button
                  type="button"
                  aria-pressed={liked}
                  onClick={() => setLiked(!liked)}
                  className={`icon-btn min-w-11 ${liked ? '!text-red' : ''}`}
                  aria-label="Like this episode"
                >
                  <HeartIcon size={24} filled={liked} />
                </button>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? 'Saving…' : 'Log it'}
                </button>
                {again && <button type="button" className="btn btn-quiet" onClick={() => setAgain(false)}>Never mind</button>}
              </div>
              <details className="mt-4">
                <summary className="link w-fit py-1 text-sm">Add a review or change the date</summary>
                <div className="mt-3 grid max-w-[34rem] gap-4">
                  <label className="grid gap-1.5 text-sm font-semibold">
                    Watched on
                    <input
                      name="watchedOn"
                      type="date"
                      className="field max-w-48"
                      // Filled in the browser: only it knows the reader's own date.
                      ref={(el) => {
                        if (!el || el.value) return;
                        el.max = today();
                        el.value = today();
                      }}
                    />
                  </label>
                  <label className="grid gap-1.5 text-sm font-semibold">
                    Review
                    <textarea name="review" rows={4} maxLength={5000} className="field text-base font-normal" placeholder="What stayed with you?" />
                  </label>
                  <label className="flex min-h-11 items-center gap-2.5 text-sm">
                    <input type="checkbox" name="spoilers" className="size-5 accent-(--blue-fill)" />
                    My review gives away what happens
                  </label>
                </div>
              </details>
            </form>
          ) : (
            <>
              <p className="flex flex-wrap items-center gap-3">
                {last.rating !== null ? <Stars rating={last.rating} size={26} /> : <span className="text-soft">No rating</span>}
                {last.liked && <span className="inline-flex items-center gap-1 text-sm font-semibold text-red"><HeartIcon size={18} filled /> Liked</span>}
                <span className="text-sm text-soft">
                  on {airDate(last.watchedOn)}
                  {logs.length > 1 && `, ${logs.length} times in all`}
                </span>
              </p>
              {last.review && <p className="post-body mt-3 whitespace-pre-line">{last.review}</p>}
              <p className="mt-4 flex flex-wrap gap-3">
                <a href={threadHref} className="btn btn-primary">Go to the thread</a>
                <button type="button" className="btn btn-quiet" onClick={() => setAgain(true)}>I watched it again</button>
                <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => undo(last.id)}>Remove this log</button>
              </p>
            </>
          )}
          {error && <p role="alert" className="mt-3 font-semibold text-red">{error}</p>}
        </div>
        {aside}
        {!aside && still && (
          <img src={still.replace('/original_untouched/', '/medium_landscape/')} alt="" width={250} height={140} loading="lazy" className="hidden h-full w-64 object-cover md:block" />
        )}
      </div>
    </section>
  );
}
