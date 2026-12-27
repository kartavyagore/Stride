export default function ActivityDetailLoading() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Loading activity">
      {/* Back link + header */}
      <div className="space-y-3">
        <div className="h-3 w-32 rounded bg-muted" />
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-2">
            <div className="flex gap-2">
              <div className="h-5 w-20 rounded-full bg-primary/25" />
              <div className="h-5 w-16 rounded-full bg-muted" />
            </div>
            <div className="h-10 w-72 max-w-full rounded-xl bg-card" />
            <div className="h-4 w-44 rounded bg-muted/70" />
          </div>
          <div className="flex flex-wrap gap-2">
            <div className="h-9 w-32 rounded-xl bg-primary/25" />
            <div className="h-9 w-28 rounded-xl bg-card" />
            <div className="h-9 w-28 rounded-xl bg-card" />
          </div>
        </div>
      </div>

      {/* 6 KPI tiles */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className="h-24 rounded-2xl border border-border-strong bg-card/80 p-4 space-y-2"
          >
            <div className="h-2.5 w-14 rounded bg-muted" />
            <div className="h-7 w-20 rounded-lg bg-muted/80" />
            <div className="h-2 w-12 rounded bg-muted/60" />
          </div>
        ))}
      </div>

      {/* Debrief card */}
      <div className="h-32 rounded-2xl border border-primary/25 bg-card/80 p-5" />

      {/* Map skeleton */}
      <div className="overflow-hidden rounded-2xl border border-border-strong bg-card/80">
        <div className="h-12 border-b border-border bg-surface/60" />
        <div className="h-[340px] w-full bg-surface sm:h-[420px]" />
      </div>

      {/* Splits & elevation skeleton */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="h-64 rounded-2xl border border-border bg-card/80 p-5" />
        <div className="h-64 rounded-2xl border border-border bg-card/80 p-5" />
      </div>
    </div>
  );
}
