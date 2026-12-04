import type { Thread } from '@episodic/contracts';
import Link from 'next/link';
import { ago, code, count, episodeHref } from '@/lib/format';
import { ChatIcon } from './icons';

export const threadHref = (slug: string, t: Thread) =>
  t.scope === 'episode' && t.kind === 'main' && t.season !== null && t.episode !== null
    ? episodeHref(slug, t.season, t.episode)
    : `/shows/${slug}/threads/${t.id}`;

export const threadTitle = (t: Thread) => {
  if (t.kind === 'user') return t.title;
  if (t.scope === 'episode' && t.season !== null && t.episode !== null) return `${code(t.season, t.episode)} discussion`;
  return t.title;
};

export function ThreadRow({ slug, thread, showName, recent }: { slug: string; thread: Thread; showName?: string; recent?: number }) {
  return (
    <li className="border-b border-line last:border-0">
      <Link href={threadHref(slug, thread)} className="group flex items-start gap-3 py-3">
        <ChatIcon className="mt-0.5 shrink-0 text-soft" size={18} />
        <span className="min-w-0 flex-1">
          <span className="block font-bold group-hover:underline">
            {showName && <>{showName}, </>}
            {threadTitle(thread)}
          </span>
          <span className="block text-sm text-soft">
            {count(thread.postCount, 'post')}
            {recent !== undefined && recent > 0 && <>, {recent.toLocaleString('en')} in the last two days</>}
            {thread.lastPostAt && recent === undefined && (
              <>, last one <time dateTime={thread.lastPostAt} suppressHydrationWarning>{ago(thread.lastPostAt)}</time></>
            )}
          </span>
        </span>
      </Link>
    </li>
  );
}
