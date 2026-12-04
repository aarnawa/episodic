import Link from 'next/link';

export default function NotFound() {
  return (
    <section className="max-w-[46rem] py-10">
      <h1 className="text-4xl">That card isn’t on the board</h1>
      <p className="mt-3 text-soft">The page may have moved, or the show isn’t on Episodic yet. Search for it and you can add it.</p>
      <p className="mt-5 flex gap-3"><Link href="/search" className="btn btn-primary">Search shows</Link><Link href="/" className="btn btn-quiet">Back to tonight</Link></p>
    </section>
  );
}
