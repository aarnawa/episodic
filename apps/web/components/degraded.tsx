const PART: Record<string, string> = {
  catalog: 'show details',
  discussion: 'discussion',
  journal: 'ratings and diary',
  insight: 'AI overview',
  identity: 'names',
};

/** Says what is missing when part of a page couldn't load. */
export function Degraded({ parts }: { parts: string[] }) {
  if (parts.length === 0) return null;
  const names = parts.map((p) => PART[p] ?? p);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return (
    <p role="status" className="mb-6 rounded-[6px] bg-(--red-tint) px-4 py-3 text-sm font-semibold">
      The {list} can’t load right now. The rest of this page is fine. Refresh in a minute to try again.
    </p>
  );
}
