import type { TonightItem } from '@episodic/contracts';
import Link from 'next/link';
import { ago, code, count, episodeHref } from '@/lib/format';
import { Poster } from './poster';

/** Tonight's lead: the card taken down off the board. */
export function TonightLead({ item }: { item: TonightItem }) {
  const { show, episode, postCount, spoiler } = item;
  const behind = spoiler.locked && spoiler.position !== null;
  const href = episodeHref(show.slug, episode.season, episode.number);
  return (
    <article className="index-card lifted">
      <div className="strip px-5 py-3 sm:px-7" data-tone="tonight">
        <h2 className="text-2xl sm:text-3xl">
          {show.name} <span className="code whitespace-nowrap">{code(episode.season, episode.number)}</span>
        </h2>
      </div>
      <div className="flex gap-5 p-5 sm:gap-7 sm:p-7">
        <Poster url={show.posterUrl} name={show.name} width={112} eager className="hidden sm:block" />
        <div className="min-w-0 flex-1">
          <p className="text-lg font-bold">{behind ? 'The title stays hidden until you get there.' : episode.name}</p>
          <p className="mt-1 text-soft">
            {episode.airstamp && <>Aired <time dateTime={episode.airstamp} suppressHydrationWarning>{ago(episode.airstamp)}</time></>}
            {show.network && <> on {show.network}</>}
            {episode.runtime && <>, {episode.runtime} minutes</>}.
          </p>
          {behind && spoiler.position && (
            <p className="mt-3 max-w-[52ch]">
              You’re on {code(spoiler.position.season, spoiler.position.episode)}, so its thread and overview stay face down.
            </p>
          )}
          <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
            <Link href={`${href}#log`} className="btn btn-primary">I just watched it</Link>
            <Link href={`${href}#thread`} className="link">
              {postCount > 0 ? `Join ${count(postCount, 'post')}` : 'Start the conversation'}
            </Link>
          </div>
        </div>
      </div>
    </article>
  );
}

export function TonightSmall({ item }: { item: TonightItem }) {
  const { show, episode, postCount, spoiler } = item;
  const behind = spoiler.locked && spoiler.position !== null;
  return (
    <Link href={episodeHref(show.slug, episode.season, episode.number)} className="index-card" prefetch={false}>
      <span className="strip" data-tone="tonight">
        <span className="truncate font-bold">{show.name}</span>
        <span className="code">{code(episode.season, episode.number)}</span>
      </span>
      <span className="flex flex-1 flex-col gap-2 p-3">
        <span className="line-clamp-2 font-bold">{behind ? 'Title hidden until you get there' : episode.name}</span>
        <span className="mt-auto text-sm text-soft">
          {postCount > 0 ? count(postCount, 'post') : 'No posts yet'}
          {episode.airstamp && <>, aired <time dateTime={episode.airstamp} suppressHydrationWarning>{ago(episode.airstamp)}</time></>}
        </span>
      </span>
    </Link>
  );
}
