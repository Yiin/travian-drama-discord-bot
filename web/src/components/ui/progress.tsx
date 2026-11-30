import { percentOf } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Sent over needed, as the Discord cards show it: gold while open, green once full. */
export function Progress({ sent, needed, className, label }: { sent: number; needed: number; className?: string; label?: string }) {
  const pct = percentOf(sent, needed);
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-label={label}
      className={cn("h-1.5 w-full overflow-hidden rounded-full bg-muted", className)}
    >
      <div
        className={cn("h-full rounded-full transition-[width] duration-500 ease-[var(--ease-out-quint)]", pct >= 100 ? "bg-success" : "bg-primary")}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}
