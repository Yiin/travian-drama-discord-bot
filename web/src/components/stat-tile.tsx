import { cn } from "@/lib/utils";

/** One headline number (dataviz stat tile): sentence-case label, then the value. */
export function StatTile({ label, value, hint, className }: { label: string; value: React.ReactNode; hint?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("grid min-w-0 content-start gap-1 rounded-lg border bg-card px-4 py-3 shadow-card", className)}>
      <span className="truncate text-xs text-muted-foreground">{label}</span>
      <span className="truncate text-xl font-semibold tracking-[-0.02em] tabular-nums">{value}</span>
      {hint ? <span className="truncate text-xs text-muted-foreground">{hint}</span> : null}
    </div>
  );
}
