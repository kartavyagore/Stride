export default function DashboardLoading() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Loading page">
      {/* Header skeleton */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <div className="h-3 w-28 rounded-full bg-primary/20" />
          <div className="h-9 w-64 rounded-xl bg-card" />
        </div>
        <div className="flex gap-2">
          <div className="h-10 w-28 rounded-xl bg-card" />
          <div className="h-10 w-32 rounded-xl bg-primary/20" />
        </div>
      </div>

      {/* KPI cards skeleton */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="h-28 rounded-2xl border border-border bg-card/80 p-5 space-y-3"
          >
            <div className="h-3 w-20 rounded bg-muted" />
            <div className="h-8 w-24 rounded-lg bg-muted/80" />
            <div className="h-2.5 w-16 rounded bg-muted/60" />
          </div>
        ))}
      </div>

      {/* Main content skeleton */}
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-3 rounded-2xl border border-border bg-card/80 p-5 lg:col-span-8">
          <div className="h-6 w-44 rounded-lg bg-muted" />
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="flex items-center gap-4 rounded-xl border border-border bg-surface/70 p-3.5"
            >
              <div className="hidden h-14 w-24 shrink-0 rounded-lg bg-muted sm:block" />
              <div className="flex-1 space-y-2">
                <div className="h-3 w-28 rounded bg-muted" />
                <div className="h-4 w-48 rounded bg-muted/80" />
                <div className="h-3 w-36 rounded bg-muted/60" />
              </div>
            </div>
          ))}
        </div>
        <div className="space-y-6 lg:col-span-4">
          <div className="h-44 rounded-2xl border border-primary/20 bg-card/80 p-5" />
          <div className="h-56 rounded-2xl border border-border bg-card/80 p-5" />
        </div>
      </div>
    </div>
  );
}
