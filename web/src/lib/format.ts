/**
 * Number formatting for the web. Ports of `src/utils/format.ts`, so the web
 * shows the same `1,200`, `500k` and `1.2M` as the bot. Keep both in step.
 */

export const ARROW = "→";

/** Troop counts: `1,200`, `12,345`. Always whole numbers with grouping. */
export function formatTroops(num: number): string {
  return Math.round(num).toLocaleString("en-US");
}

/** Resource amounts: `950`, `500k`, `1.2M`, `2M`. One decimal only when it carries information. */
export function formatResources(num: number): string {
  const abs = Math.abs(num);
  if (abs >= 1_000_000) return scaled(num, 1_000_000, "M");
  if (abs >= 1_000) return scaled(num, 1_000, "k");
  return Math.round(num).toString();
}

function scaled(num: number, unit: number, suffix: string): string {
  const value = num / unit;
  const rounded = Math.abs(value) < 10 ? Math.round(value * 10) / 10 : Math.round(value);
  return `${rounded}${suffix}`;
}

/** Population and other plain counts: `12,345`. */
export function formatNumber(num: number): string {
  return num.toLocaleString("en-US");
}

/** Whole-number percent of `sent` over `needed`, capped at 100. `needed` of 0 gives 0. */
export function percentOf(sent: number, needed: number): number {
  if (needed <= 0) return 0;
  return Math.min(100, Math.round((sent / needed) * 100));
}

/** Travian coordinates as the game writes them: `(12|-34)`. */
export function formatCoords(x: number, y: number): string {
  return `(${x}|${y})`;
}
