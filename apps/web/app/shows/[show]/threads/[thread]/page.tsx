import type { PostNodeView, ShowPage } from '@episodic/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { ThreadView } from '@/components/thread-view';
import { threadTitle } from '@/components/thread-list';
import { get, getSession } from '@/lib/api';

const load = cache((slug: string) => get<ShowPage>(`/v1/pages/show/${encodeURIComponent(slug)}`));
type Props = PageProps<'/shows/[show]/threads/[thread]'>;

async function find(props: Props) {
  const p = await props.params;
  const page = await load(p.show);
  const thread = page.threads.find((t) => t.id === p.thread);
  if (!thread) notFound();
  return { page, thread };
}
export async function generateMetadata(props: Props): Promise<Metadata> {
  const { page, thread } = await find(props);
  return { title: `${threadTitle(thread)}, ${page.show.name}` };
}

export default async function ThreadPage(props: Props) {
  const [{ page, thread }, query, me] = await Promise.all([find(props), props.searchParams, getSession()]);
  const sort = query.sort === 'new' || query.sort === 'controversial' ? query.sort : 'top';
  const href = `/shows/${page.show.slug}/threads/${thread.id}`;
  const posts = await get<{ items: PostNodeView[]; nextCursor: string | null }>(`/v1/threads/${thread.id}/posts?sort=${sort}&limit=30`).catch(() => null);
  return (
    <div className="max-w-[52rem]" id="thread">
      <nav aria-label="Breadcrumb" className="text-sm"><Link className="link" href={`/shows/${page.show.slug}`}>{page.show.name}</Link></nav>
      <h1 className="mt-2 mb-6 text-3xl">{threadTitle(thread)}</h1>
      <ThreadView
        key={sort}
        threadId={thread.id}
        heading="Posts"
        postCount={thread.postCount}
        initial={posts?.items ?? null}
        initialCursor={posts?.nextCursor ?? null}
        sort={sort}
        base={`${href}?`}
        me={me ? { id: me.id, handle: me.handle, displayName: me.displayName, avatarHue: me.avatarHue } : null}
        signInNext={href}
      />
    </div>
  );
}
