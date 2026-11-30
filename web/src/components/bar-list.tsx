import "./chart-colors.css";
import { cn } from "@/lib/utils";

export interface BarListRow {
  id: string;
  label: React.ReactNode;
  /** Plain text for the screen reader label. */
  name: string;
  value: number;
  valueText: string;
}

/**
 * Horizontal bars, one per row, value at the tip (dataviz: bars at most 24 px
 * thick, 4 px rounded data-end, square at the baseline). Plain HTML, so it
 * reflows to a phone and every value is readable without hover.
 */
export function BarList({ rows, onSelect, className }: { rows: BarListRow[]; onSelect?: (id: string) => void; className?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ol className={cn("grid gap-1", className)}>
      {rows.map((row, i) => {
        const pct = Math.max(0.5, (row.value / max) * 100);
        const body = (
          <>
            <span className="w-5 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{i + 1}</span>
            <span className="grid min-w-0 flex-1 gap-1">
              <span className="truncate text-sm">{row.label}</span>
              <span className="flex items-center gap-2">
                <span className="h-2.5 rounded-r-[4px] bg-[var(--chart-1)] transition-[filter] [@media(hover:hover)]:group-hover:brightness-110" style={{ width: `calc((100% - 4.5rem) * ${pct / 100})` }} />
                <span className="shrink-0 text-xs font-medium tabular-nums">{row.valueText}</span>
              </span>
            </span>
          </>
        );
        return (
          <li key={row.id}>
            {onSelect ? (
              <button
                type="button"
                onClick={() => onSelect(row.id)}
                aria-label={`${row.name}: ${row.valueText}`}
                className="group flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left transition-colors [@media(hover:hover)]:hover:bg-accent/60"
              >
                {body}
              </button>
            ) : (
              <div className="flex items-center gap-3 px-2 py-1.5">{body}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
