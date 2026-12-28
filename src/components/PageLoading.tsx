/** Shown the moment a link is tapped, while the page's data is on its way. */
export default function PageLoading() {
  return (
    <div role="status">
      <span className="sr-only">Loading…</span>
      <div aria-hidden>
        <div className="h-9 w-40 rounded-lg bg-raised" />
        <div className="mt-2 h-4 w-56 max-w-full rounded bg-raised" />
        <div className="card mt-6 divide-y divide-line">
          {[52, 68, 44, 60, 56].map((w) => (
            <div key={w} className="px-4 py-3.5">
              <div className="h-4 rounded bg-raised" style={{ width: `${w}%` }} />
              <div className="mt-2 h-3 w-1/4 rounded bg-raised" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
