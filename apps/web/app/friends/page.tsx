import type { ActivityView } from '@episodic/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { FeedItem } from '@/components/feed';
import { get, getSession } from '@/lib/api';

export const metadata: Metadata = { title: 'Friends' };

export default async function Friends({ searchParams }: PageProps<'/friends'>) {
  if (!(await getSession())) redirect('/signin?next=/friends');
  const { cursor } = await searchParams;
  const after = typeof cursor === 'string' ? `&cursor=${encodeURIComponent(cursor)}` : '';
  const feed = await get<{ items: ActivityView[]; nextCursor: string | null }>(`/v1/feed?limit=30${after}`);
  return (
    <div className="max-w-[46rem]">
      <h1 className="mb-4 text-4xl">Friends</h1>
      {feed.items.length === 0 ? (
        <p className="text-soft">
          {after ? 'That’s everything.' : <>No one you follow has logged anything yet. Open a thread and follow people whose taste you like. <Link className="link" href="/">See what’s being talked about</Link></>}
        </p>
      ) : (
        <ul>{feed.items.map((f) => <FeedItem key={f.id} item={f} />)}</ul>
      )}
      {feed.nextCursor && <Link className="btn btn-quiet mt-5" href={`/friends?cursor=${encodeURIComponent(feed.nextCursor)}`}>Older</Link>}
    </div>
  );
}
