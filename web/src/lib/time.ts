import { useSyncExternalStore } from "react";

/** One shared 1 s clock for every countdown on screen. */
let now = Date.now();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    timer = setInterval(() => {
      now = Date.now();
      for (const l of listeners) l();
    }, 1000);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

export function useNow(): number {
  return useSyncExternalStore(subscribe, () => now);
}

/** `2h 05m`, `4m 09s`, `12s`, or `3d 4h` for long spans. Negative spans give the same text. */
export function formatDuration(ms: number): string {
  const total = Math.floor(Math.abs(ms) / 1000);
  const d = Math.floor(total / 86_400);
  const h = Math.floor((total % 86_400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${pad(m)}m`;
  if (m > 0) return `${m}m ${pad(s)}s`;
  return `${s}s`;
}

/** `in 4m 09s` or `4m 09s ago`. */
export function formatCountdown(at: number, from: number): string {
  const diff = at - from;
  return diff >= 0 ? `in ${formatDuration(diff)}` : `${formatDuration(diff)} ago`;
}

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** `5 minutes ago`, `yesterday`, `in 2 hours`: for activity feeds, where seconds do not matter. */
export function formatRelative(at: number, from: number): string {
  const sec = Math.round((at - from) / 1000);
  const abs = Math.abs(sec);
  if (abs < 45) return "just now";
  if (abs < 3600) return rtf.format(Math.round(sec / 60), "minute");
  if (abs < 86_400) return rtf.format(Math.round(sec / 3600), "hour");
  return rtf.format(Math.round(sec / 86_400), "day");
}

/** Date and time in a time zone, as `Mon 30 Nov, 21:05`. Invalid zones fall back to the viewer's. */
export function formatInZone(at: number, timeZone: string | undefined, style: "datetime" | "time" | "date" = "datetime"): string {
  const options: Intl.DateTimeFormatOptions =
    style === "time"
      ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }
      : style === "date"
        ? { weekday: "short", day: "numeric", month: "short" }
        : { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
  try {
    return new Intl.DateTimeFormat("en-GB", { ...options, timeZone }).format(at);
  } catch {
    return new Intl.DateTimeFormat("en-GB", options).format(at);
  }
}

/** Discord timestamp styles (`<t:unix:R>`), rendered in the viewer's zone as Discord does. */
export function formatDiscordTimestamp(unix: number, style: string, from: number): string {
  const at = unix * 1000;
  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", o).format(at);
  switch (style) {
    case "t":
      return fmt({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    case "T":
      return fmt({ hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
    case "d":
      return fmt({ day: "2-digit", month: "2-digit", year: "numeric" });
    case "D":
      return fmt({ day: "numeric", month: "long", year: "numeric" });
    case "F":
      return fmt({ weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    case "R":
      return formatCountdown(at, from);
    default:
      return fmt({ day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  }
}
