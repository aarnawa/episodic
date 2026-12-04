import type { Metadata } from 'next';
import { SearchPanel } from '@/components/search-dialog';
import { getSession } from '@/lib/api';

export const metadata: Metadata = { title: 'Search' };

export default async function Search({ searchParams }: PageProps<'/search'>) {
  const [{ q }, me] = await Promise.all([searchParams, getSession()]);
  return (
    <div className="max-w-[46rem]">
      <h1 className="mb-4 text-4xl">Search</h1>
      <div className="panel"><SearchPanel signedIn={!!me} initial={typeof q === 'string' ? q : ''} /></div>
    </div>
  );
}
