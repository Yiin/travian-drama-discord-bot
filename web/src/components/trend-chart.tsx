import "./chart-colors.css";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import type { NameType, ValueType } from "recharts/types/component/DefaultTooltipContent";

export interface TrendPoint {
  /** Epoch milliseconds. */
  at: number;
  value: number;
}

/**
 * One series over time (dataviz: 2 px line, 10% area wash, hairline solid
 * grid, crosshair tooltip that snaps to the nearest point). A single series
 * has no legend; the card title names it.
 */
export function TrendChart({
  points,
  formatValue,
  formatTick,
  formatAt,
  label,
  height = 220,
}: {
  points: TrendPoint[];
  formatValue: (value: number) => string;
  /** Short x-axis tick text. */
  formatTick: (at: number) => string;
  /** Full time text for the tooltip. */
  formatAt: (at: number) => string;
  /** What the series is, for the tooltip and screen readers. */
  label: string;
  height?: number;
}) {
  return (
    <div role="img" aria-label={`${label} chart. The table below lists the same values.`} style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeWidth={1} />
          <XAxis
            dataKey="at"
            type="number"
            scale="time"
            domain={["dataMin", "dataMax"]}
            tickFormatter={formatTick}
            tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            tickLine={false}
            axisLine={{ stroke: "var(--border)" }}
            minTickGap={24}
          />
          <YAxis
            tickFormatter={formatValue}
            tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={44}
            allowDecimals={false}
          />
          <Tooltip
            cursor={{ stroke: "var(--muted-foreground)", strokeWidth: 1 }}
            content={(props: TooltipContentProps<ValueType, NameType>) => <TrendTooltip {...props} label={label} formatAt={formatAt} formatValue={formatValue} />}
            isAnimationActive={false}
          />
          <Area
            type="monotone"
            dataKey="value"
            stroke="var(--chart-1)"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            fill="var(--chart-1)"
            fillOpacity={0.1}
            dot={false}
            activeDot={{ r: 4, fill: "var(--chart-1)", stroke: "var(--card)", strokeWidth: 2 }}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function TrendTooltip({
  active,
  payload,
  label: seriesLabel,
  formatAt,
  formatValue,
}: TooltipContentProps<ValueType, NameType> & { label: string; formatAt: (at: number) => string; formatValue: (v: number) => string }) {
  const point = active ? (payload?.[0]?.payload as TrendPoint | undefined) : undefined;
  if (!point) return null;
  return (
    <div className="grid gap-0.5 rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-pop">
      <span className="text-muted-foreground">{formatAt(point.at)}</span>
      <span className="flex items-center gap-1.5">
        <span aria-hidden className="h-0.5 w-3 rounded-full bg-[var(--chart-1)]" />
        <span className="font-semibold tabular-nums">{formatValue(point.value)}</span>
        <span className="text-muted-foreground">{seriesLabel}</span>
      </span>
    </div>
  );
}
