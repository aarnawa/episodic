import type { ShowSummary } from '@episodic/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Poster } from '@/components/poster';
import { get } from '@/lib/api';
import { average, count, year } from '@/lib/format';

export const metadata: Metadata = { title: 'Shows' };
const SORTS = { popular: 'Most talked about', rating: 'Highest rated', recent: 'Newest here' } as const;
type Sort = keyof typeof SORTS;

export default async function Shows({ searchParams }: PageProps<'/shows'>) {
  const wanted = (await searchParams).sort;
  const sort: Sort = typeof wanted === 'string' && wanted in SORTS ? (wanted as Sort) : 'popular';
  const { items } = await get<{ items: ShowSummary[] }>(`/v1/shows?sort=${sort}`);
  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-4xl">Shows</h1>
        <nav aria-label="Sort shows" className="flex flex-wrap gap-1">
          {(Object.keys(SORTS) as Sort[]).map((s) => (
            <Link key={s} href={`/shows?sort=${s}`} className="tab" aria-current={s === sort ? 'page' : undefined}>{SORTS[s]}</Link>
          ))}
        </nav>
      </div>
      {items.length === 0 ? (
        <p className="text-soft">No shows yet. Search for one to add it.</p>
      ) : (
        <ul className="grid grid-cols-1 gap-x-8 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((s) => (
            <li key={s.id} className="border-b border-line">
              <Link href={`/shows/${s.slug}`} className="group flex items-center gap-4 py-4">
                <Poster url={s.posterUrl} name={s.name} width={64} />
                <span className="min-w-0 flex-1">
                  <span className="block text-lg font-bold group-hover:underline">{s.name}</span>
                  <span className="block text-sm text-soft">{[year(s.premiered), s.network, s.genres.slice(0, 2).join(' and ')].filter(Boolean).join(', ')}</span>
                </span>
                {s.rating.average !== null && (
                  <span className="text-right">
                    <span className="code block text-2xl leading-none">{average(s.rating.average)}</span>
                    <span className="text-xs text-soft">{count(s.rating.count, 'rating')}</span>
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
