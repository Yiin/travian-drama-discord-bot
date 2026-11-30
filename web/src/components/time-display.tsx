import { formatCountdown, formatInZone, useNow } from "@/lib/time";
import { cn } from "@/lib/utils";
import { Tooltip } from "./ui/tooltip";

/**
 * A time in the server's time zone, with the viewer's local time on hover and
 * focus, and an optional live countdown (design "UX outline").
 */
export function TimeDisplay({
  at,
  timeZone,
  style = "datetime",
  countdown,
  className,
}: {
  at: number;
  timeZone?: string;
  style?: "datetime" | "time" | "date";
  countdown?: boolean;
  className?: string;
}) {
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const serverText = formatInZone(at, timeZone, style);
  const localText = formatInZone(at, local, "datetime");
  return (
    <Tooltip
      content={
        <span className="grid gap-0.5">
          {timeZone ? <span>Server ({timeZone}): {formatInZone(at, timeZone, "datetime")}</span> : null}
          <span>Your time ({local}): {localText}</span>
        </span>
      }
    >
      <time dateTime={new Date(at).toISOString()} tabIndex={0} className={cn("inline-flex items-baseline gap-1.5 rounded-sm tabular-nums", className)}>
        <span>{serverText}</span>
        {countdown ? <Countdown at={at} /> : null}
      </time>
    </Tooltip>
  );
}

/** `in 4m 09s`, ticking. Turns red in the last five minutes, grey once past. */
export function Countdown({ at, className }: { at: number; className?: string }) {
  const now = useNow();
  const left = at - now;
  return (
    <span
      className={cn(
        "font-mono text-xs tabular-nums",
        left < 0 ? "text-muted-foreground" : left < 5 * 60_000 ? "font-semibold text-danger" : "text-primary-text",
        className,
      )}
    >
      {formatCountdown(at, now)}
    </span>
  );
}
