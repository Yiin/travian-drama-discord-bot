/**
 * Reminder windows are stored as UTC `HH:MM` (`/reminder add from: to:`).
 * The page shows and takes them in the server's time zone, so these convert
 * with the zone's offset at `at` (today by default).
 * shortcut: one offset for both ends, so a window entered on a DST-change day
 * can be an hour off until the next edit; fine for reminder windows.
 */

const pad = (n: number) => String(n).padStart(2, "0");

export function parseClock(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h < 24 && min < 60 ? h * 60 + min : null;
}

const formatClock = (minutes: number) => {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
};

/** Minutes the zone is ahead of UTC at `at` (Europe/Vilnius in winter: 120). */
export function zoneOffsetMinutes(timeZone: string | undefined, at: number): number {
  if (!timeZone || timeZone === "UTC") return 0;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return Math.round((asUtc - Math.floor(at / 60_000) * 60_000) / 60_000);
}

/** Server-time `HH:MM` to the UTC `HH:MM` the API wants, or null when it is not a time. */
export function serverToUtc(hhmm: string, timeZone: string | undefined, at = Date.now()): string | null {
  const m = parseClock(hhmm);
  return m === null ? null : formatClock(m - zoneOffsetMinutes(timeZone, at));
}

/** Stored UTC `HH:MM` to server time. */
export function utcToServer(hhmm: string, timeZone: string | undefined, at = Date.now()): string {
  const m = parseClock(hhmm);
  return m === null ? hhmm : formatClock(m + zoneOffsetMinutes(timeZone, at));
}
