import type { TrendPoint } from "@/components/trend-chart";

const DAY = 86_400_000;

/** `YYYY-MM-DD` of an instant in a time zone (the viewer's when the zone is unknown or invalid). */
export function dayKey(at: number, timeZone?: string): string {
  const opts: Intl.DateTimeFormatOptions = { year: "numeric", month: "2-digit", day: "2-digit" };
  try {
    return new Intl.DateTimeFormat("en-CA", { ...opts, timeZone }).format(at);
  } catch {
    return new Intl.DateTimeFormat("en-CA", opts).format(at);
  }
}

/**
 * Troops per calendar day in the server's zone, with empty days filled in as
 * zero so the line does not bridge gaps. Each point sits at UTC midnight of
 * its day, so format it with `timeZone: "UTC"`. Keeps the last `maxDays` days.
 */
export function dailyTotals(rows: { timestamp: number; troops: number }[], timeZone?: string, maxDays = 90): TrendPoint[] {
  if (rows.length === 0) return [];
  const sums = new Map<number, number>();
  for (const row of rows) {
    const at = Date.parse(`${dayKey(row.timestamp, timeZone)}T00:00:00Z`);
    sums.set(at, (sums.get(at) ?? 0) + row.troops);
  }
  const days = [...sums.keys()].sort((a, b) => a - b);
  const last = days[days.length - 1];
  const first = Math.max(days[0], last - (maxDays - 1) * DAY);
  const points: TrendPoint[] = [];
  for (let at = first; at <= last; at += DAY) points.push({ at, value: sums.get(at) ?? 0 });
  return points;
}

/** Troops reported in the 7 days that end at `end` (inclusive). */
export function weekTotal(rows: { timestamp: number; troops: number }[], end: number): number {
  const since = end - 7 * 86_400_000;
  return rows.reduce((sum, row) => (row.timestamp > since && row.timestamp <= end ? sum + row.troops : sum), 0);
}
