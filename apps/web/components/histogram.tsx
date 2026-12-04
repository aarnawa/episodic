import { stars } from '@/lib/format';

/** Bars are exact: each height is that step's share of the tallest, and nothing is rounded up. */
export function Histogram({ counts, average, label }: { counts: number[]; average: number | null; label: string }) {
  const total = counts.reduce((a, b) => a + b, 0);
  const max = Math.max(...counts, 1);
  if (total === 0) return <p className="text-sm text-soft">No ratings yet. Yours would be the first.</p>;
  return (
    <div>
      <p className="flex items-baseline gap-2">
        <span className="code text-3xl">{average === null ? '–' : (average / 2).toFixed(1)}</span>
        <span className="text-sm text-soft">
          out of 5 from {total.toLocaleString('en')} {total === 1 ? 'rating' : 'ratings'}
        </span>
      </p>
      <div className="mt-3 flex h-20 items-end gap-1" aria-hidden="true">
        {counts.map((n, i) => (
          <span key={i} className="flex h-full flex-1 items-end border-b-2 border-line" title={`${stars(i + 1)} stars: ${n}`}>
            <span className="w-full rounded-t-[2px] bg-(--blue-fill)" style={{ height: `${(n / max) * 100}%` }} />
          </span>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-xs text-soft" aria-hidden="true">
        <span>½ star</span>
        <span>5 stars</span>
      </div>
      <table className="sr-only">
        <caption>{label}</caption>
        <thead>
          <tr><th scope="col">Stars</th><th scope="col">Ratings</th></tr>
        </thead>
        <tbody>
          {counts.map((n, i) => (
            <tr key={i}><th scope="row">{stars(i + 1)}</th><td>{n}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
