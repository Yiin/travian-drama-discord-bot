import { Scope, scopeKey } from "../config/scope";
import { docStore, transaction } from "../db";
import { currentServerKey, currentWorld, resolveWorld, rowsInWorld, worldResolver, worldSince } from "./worlds";

export interface StatsContribution {
  userId: string;
  x: number;
  y: number;
  troops: number;
  timestamp: number;
  /** Server key when the row was written; its world follows from key and time. Absent on rows from before worlds. */
  serverKey?: string;
}

export interface GuildStats {
  contributions: StatsContribution[];
  /** Last reset of any world, kept for the rollback image. */
  lastReset: number;
  /** Last reset per world id. */
  worldResets?: Record<string, number>;
}

/** One row per scope in `defense_stats`. Was `data/stats.json`. */
const store = docStore<GuildStats>("defense_stats", "scope_key");

function getDefaultGuildStats(): GuildStats {
  return {
    contributions: [],
    lastReset: Date.now(),
  };
}

export function getGuildStats(scope: Scope): GuildStats {
  return store.get(scopeKey(scope)) ?? getDefaultGuildStats();
}

/** The scope's rows in one world (default: the current world). An unknown world id has no rows. */
export function getWorldContributions(scope: Scope, worldId?: string): StatsContribution[] {
  const world = resolveWorld(scope, worldId);
  if (!world) return [];
  return rowsInWorld(scope.guildId, getGuildStats(scope).contributions, world.id);
}

/**
 * Record a contribution to stats.
 */
export function recordContribution(
  scope: Scope,
  userId: string,
  x: number,
  y: number,
  troops: number
): void {
  store.update(scopeKey(scope), (current) => {
    const stats = current ?? getDefaultGuildStats();
    stats.contributions.push({
      userId,
      x,
      y,
      troops,
      timestamp: Date.now(),
      serverKey: currentServerKey(scope.guildId),
    });
    return stats;
  });
}

/**
 * Remove a contribution from stats (for undo support).
 * Removes the most recent matching contribution.
 */
export function removeContribution(
  scope: Scope,
  userId: string,
  x: number,
  y: number,
  troops: number
): boolean {
  return transaction(() => {
    const key = scopeKey(scope);
    const stats = store.get(key);
    if (!stats) return false;

    // Find the most recent matching contribution (search from end)
    for (let i = stats.contributions.length - 1; i >= 0; i--) {
      const c = stats.contributions[i];
      if (c.userId === userId && c.x === x && c.y === y && c.troops === troops) {
        stats.contributions.splice(i, 1);
        store.put(key, stats);
        return true;
      }
    }

    return false;
  });
}

export interface LeaderboardEntry {
  userId: string;
  totalTroops: number;
  villageCount: number;
}

/**
 * Get leaderboard: users sorted by total troops sent (descending).
 */
export function getLeaderboard(scope: Scope, worldId?: string): LeaderboardEntry[] {
  const contributions = getWorldContributions(scope, worldId);

  // Aggregate by user
  const byUser = new Map<string, { totalTroops: number; villages: Set<string> }>();

  for (const c of contributions) {
    const entry = byUser.get(c.userId) || { totalTroops: 0, villages: new Set() };
    entry.totalTroops += c.troops;
    entry.villages.add(`${c.x}|${c.y}`);
    byUser.set(c.userId, entry);
  }

  // Convert to array and sort
  const result: LeaderboardEntry[] = [];
  for (const [userId, data] of byUser) {
    result.push({
      userId,
      totalTroops: data.totalTroops,
      villageCount: data.villages.size,
    });
  }

  result.sort((a, b) => b.totalTroops - a.totalTroops);
  return result;
}

export interface UserStatsVillage {
  x: number;
  y: number;
  troops: number;
}

export interface UserStats {
  userId: string;
  totalTroops: number;
  villages: UserStatsVillage[];
}

/**
 * Get stats for a specific user.
 */
export function getUserStats(scope: Scope, userId: string, worldId?: string): UserStats | null {
  const contributions = getWorldContributions(scope, worldId);

  // Aggregate by village for this user
  const byVillage = new Map<string, UserStatsVillage>();
  let totalTroops = 0;

  for (const c of contributions) {
    if (c.userId !== userId) continue;

    const key = `${c.x}|${c.y}`;
    const entry = byVillage.get(key) || { x: c.x, y: c.y, troops: 0 };
    entry.troops += c.troops;
    totalTroops += c.troops;
    byVillage.set(key, entry);
  }

  if (totalTroops === 0) {
    return null;
  }

  const villages = Array.from(byVillage.values());
  villages.sort((a, b) => b.troops - a.troops);

  return {
    userId,
    totalTroops,
    villages,
  };
}

export interface VillageStatsContributor {
  userId: string;
  troops: number;
}

export interface VillageStats {
  x: number;
  y: number;
  totalTroops: number;
  contributors: VillageStatsContributor[];
}

/**
 * Get stats for a specific village.
 */
export function getVillageStats(scope: Scope, x: number, y: number, worldId?: string): VillageStats | null {
  const contributions = getWorldContributions(scope, worldId);

  // Aggregate by contributor for this village
  const byContributor = new Map<string, number>();
  let totalTroops = 0;

  for (const c of contributions) {
    if (c.x !== x || c.y !== y) continue;

    const current = byContributor.get(c.userId) || 0;
    byContributor.set(c.userId, current + c.troops);
    totalTroops += c.troops;
  }

  if (totalTroops === 0) {
    return null;
  }

  const contributors: VillageStatsContributor[] = [];
  for (const [userId, troops] of byContributor) {
    contributors.push({ userId, troops });
  }
  contributors.sort((a, b) => b.troops - a.troops);

  return {
    x,
    y,
    totalTroops,
    contributors,
  };
}

export interface AllVillageStatsEntry {
  x: number;
  y: number;
  totalTroops: number;
  contributorCount: number;
}

/**
 * Get all villages sorted by total troops (descending).
 */
export function getAllVillageStats(scope: Scope, worldId?: string): AllVillageStatsEntry[] {
  const contributions = getWorldContributions(scope, worldId);

  // Aggregate by village
  const byVillage = new Map<string, { x: number; y: number; totalTroops: number; contributors: Set<string> }>();

  for (const c of contributions) {
    const key = `${c.x}|${c.y}`;
    const entry = byVillage.get(key) || { x: c.x, y: c.y, totalTroops: 0, contributors: new Set() };
    entry.totalTroops += c.troops;
    entry.contributors.add(c.userId);
    byVillage.set(key, entry);
  }

  // Convert to array and sort
  const result: AllVillageStatsEntry[] = [];
  for (const data of byVillage.values()) {
    result.push({
      x: data.x,
      y: data.y,
      totalTroops: data.totalTroops,
      contributorCount: data.contributors.size,
    });
  }

  result.sort((a, b) => b.totalTroops - a.totalTroops);
  return result;
}

/**
 * Clear the scope's defense stats in its current world. Rows of past worlds stay.
 */
export function resetStats(scope: Scope): void {
  const world = currentWorld(scope);
  store.update(scopeKey(scope), (current) => {
    const stats = current ?? getDefaultGuildStats();
    const worldOf = worldResolver(scope.guildId);
    const now = Date.now();
    return {
      ...stats,
      contributions: stats.contributions.filter((c) => worldOf(c) !== world.id),
      lastReset: now,
      worldResets: { ...stats.worldResets, [world.id]: now },
    };
  });
}

/**
 * When the stats of a world start: its last reset, else the legacy reset time
 * when it falls inside the world, else the world's start (0 when unknown).
 */
export function getLastResetTime(scope: Scope, worldId?: string): number {
  const world = resolveWorld(scope, worldId);
  if (!world) return 0;
  return worldSince(store.get(scopeKey(scope)), world);
}
