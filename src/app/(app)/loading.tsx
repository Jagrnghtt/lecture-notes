export default function Loading() {
  return (
    <div role="status" className="space-y-5 motion-safe:animate-pulse">
      <span className="sr-only">Loading page…</span>
      <div className="h-9 w-44 rounded-xl bg-[var(--border)]" />
      <div className="space-y-4 rounded-2xl border bg-[var(--surface)] p-5">
        <div className="h-5 w-2/3 rounded-lg bg-[var(--surface-subtle)]" />
        <div className="h-12 rounded-xl bg-[var(--surface-subtle)]" />
        <div className="h-12 rounded-xl bg-[var(--surface-subtle)]" />
      </div>
    </div>
  );
}
