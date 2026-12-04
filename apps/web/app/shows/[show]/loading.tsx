export default function Loading() {
  return (
    <div aria-busy="true">
      <p className="sr-only" role="status">Loading the show</p>
      <div className="flex items-end gap-6"><span className="skeleton h-[9rem] w-[6.5rem]" /><span className="grid flex-1 gap-3"><span className="skeleton h-12 w-2/3" /><span className="skeleton h-4 w-1/3" /></span></div>
      <div className="mt-10 grid grid-cols-[repeat(auto-fill,minmax(7.25rem,1fr))] gap-3">{Array.from({ length: 10 }, (_, i) => <span key={i} className="skeleton h-[7.5rem]" />)}</div>
    </div>
  );
}
