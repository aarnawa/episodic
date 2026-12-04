import type { ActivityView } from '@episodic/contracts';
import Link from 'next/link';
import { ago, code, episodeHref } from '@/lib/format';
import { Avatar, UserName } from './avatar';
import { Stars } from './icons';

const VERB = { logged: 'watched', reviewed: 'reviewed', posted: 'posted about', followed: 'followed someone' } as const;

export function FeedItem({ item }: { item: ActivityView }) {
  const hasEpisode = item.show && item.season !== null && item.episode !== null;
  return (
    <li className="flex gap-3 border-b border-line py-3 last:border-0">
      <Avatar user={item.actor} size={34} />
      <div className="min-w-0 flex-1 text-sm">
        <p>
          <UserName user={item.actor} /> {VERB[item.verb]}{' '}
          {hasEpisode && (
            <Link className="link" href={episodeHref(item.show!.slug, item.season!, item.episode!)}>
              {item.show!.name} {code(item.season!, item.episode!)}
            </Link>
          )}
          {!hasEpisode && item.show && (
            <Link className="link" href={`/shows/${item.show.slug}`}>{item.show.name}</Link>
          )}
        </p>
        {item.rating !== null && <Stars rating={item.rating} size={14} className="mt-1" />}
        {/* Excerpts come with spoiler tags already masked, but they can still describe the episode. */}
        {item.excerpt && (
          <details className="mt-1">
            <summary className="link w-fit py-1 text-xs">Read what they said</summary>
            <p className="mt-1 max-w-[60ch]">{item.excerpt}</p>
          </details>
        )}
        <p className="mt-1 text-xs text-soft">
          <time dateTime={item.createdAt} suppressHydrationWarning>{ago(item.createdAt)}</time>
        </p>
      </div>
    </li>
  );
}
