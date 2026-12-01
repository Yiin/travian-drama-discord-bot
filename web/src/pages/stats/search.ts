export const STATS_TABS = ["leaderboard", "member", "villages", "players"] as const;
export type StatsTab = (typeof STATS_TABS)[number];

/** Stats page URL state, so every view (`/stats user`, `/stats village`, …) has a link. */
export interface StatsSearch {
  tab?: StatsTab;
  /** Member view: a user ID. Absent means the viewer (`/stats me`). */
  user?: string;
  /** Village detail: `x|y`. */
  village?: string;
  /** Player view: exact Travian player name. */
  player?: string;
  /** Game world id (`ts31.x3.europe@2026-03-02`). Absent means the current world. */
  world?: string;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 64) : undefined);

export function validateStatsSearch(search: Record<string, unknown>): StatsSearch {
  const tab = STATS_TABS.find((t) => t === search.tab);
  const user = str(search.user);
  return {
    tab: tab === "leaderboard" ? undefined : tab,
    user: user && /^\d+$/.test(user) ? user : undefined,
    village: str(search.village),
    player: str(search.player),
    world: str(search.world),
  };
}
