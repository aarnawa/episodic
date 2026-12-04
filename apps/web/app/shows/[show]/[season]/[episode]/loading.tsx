export default function Loading() {
  return (
    <div aria-busy="true">
      <p className="sr-only" role="status">Loading the episode</p>
      <span className="skeleton block h-4 w-40" />
      <span className="skeleton mt-3 block h-12 w-2/3" />
      <div className="mt-8 grid grid-cols-1 gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1fr)_26rem]">
        <div className="grid gap-5"><span className="skeleton h-44" /><span className="skeleton h-24" /><span className="skeleton h-24" /></div>
        <span className="skeleton hidden h-96 lg:block" />
      </div>
    </div>
  );
}
