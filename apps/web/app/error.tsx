'use client';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <section className="max-w-[46rem] py-10">
      <h1 className="text-4xl">This page didn’t load</h1>
      <p className="mt-3 text-soft">Something broke on our side. Your posts and ratings are safe.</p>
      <button type="button" className="btn btn-primary mt-5" onClick={reset}>Try again</button>
    </section>
  );
}
