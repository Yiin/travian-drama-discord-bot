import { getScopeConfig } from "../config/guild-config";
import { Scope } from "../config/scope";
import {
  getMapLink,
  getPlayerByExactName,
  getRallyPointLink,
  SendType,
  getTribeName,
  getVillageAt,
} from "../services/map-data";
import { getAccountForUser, getGuildPlayerData } from "../services/player-accounts";
import { getGuildPushStats } from "../services/push-stats";
import {
  getAllVillageStats,
  getGuildStats,
  getLastResetTime,
  getLeaderboard,
  getUserStats,
  getVillageStats,
  getWorldContributions,
} from "../services/stats";
import { currentWorld, scopeWorlds, type WorldInfo } from "../services/worlds";

export interface LeaderboardRow {
  rank: number;
  userId: string;
  account: string | null;
  totalTroops: number;
  villageCount: number;
}

export interface LeaderboardQueryResult {
  lastReset: number;
  totalTroops: number;
  entries: LeaderboardRow[];
}

export interface EnrichedVillageCoords {
  x: number;
  y: number;
  villageName: string | null;
  playerName: string | null;
  allianceName: string | null;
  rallyUrl: string | null;
  mapUrl: string | null;
}

export interface UserStatsVillageRow extends EnrichedVillageCoords {
  troops: number;
}

export interface UserStatsQueryResult {
  userId: string;
  account: string | null;
  lastReset: number;
  totalTroops: number;
  villageCount: number;
  villages: UserStatsVillageRow[];
}

export interface PlayerStatsVillageRow {
  x: number;
  y: number;
  villageId: number;
  targetMapId: number;
  villageName: string;
  population: number;
  collected: number;
  contributorCount: number;
  rallyUrl: string;
  mapUrl: string;
}

export type PlayerStatsQueryResult =
  | { found: false; reason: "not-configured" | "not-found" }
  | {
      found: true;
      player: {
        playerId: number;
        playerName: string;
        allianceId: number;
        allianceName: string | null;
        totalPopulation: number;
        villageCount: number;
        tribe: string | null;
      };
      totalCollected: number;
      villages: PlayerStatsVillageRow[];
    };

export interface AllVillageStatsRow extends EnrichedVillageCoords {
  rank: number;
  totalTroops: number;
  contributorCount: number;
}

export interface AllVillagesQueryResult {
  lastReset: number;
  totalTroops: number;
  villageCount: number;
  villages: AllVillageStatsRow[];
}

export interface VillageContributorRow {
  userId: string;
  account: string | null;
  troops: number;
}

export interface VillageDetailQueryResult extends EnrichedVillageCoords {
  totalTroops: number;
  contributorCount: number;
  contributors: VillageContributorRow[];
}

export interface ContributionRow {
  userId: string;
  account: string | null;
  x: number;
  y: number;
  troops: number;
  timestamp: number;
}

export interface ContributionsQueryResult {
  lastReset: number;
  contributions: ContributionRow[];
}

function accountLookup(guildId: string): Map<string, string> {
  const accounts = getGuildPlayerData(guildId).accounts;
  const byUser = new Map<string, string>();
  for (const [name, userIds] of Object.entries(accounts)) {
    for (const id of userIds) byUser.set(id, name);
  }
  return byUser;
}

async function enrichCoords(serverKey: string | undefined, x: number, y: number): Promise<EnrichedVillageCoords> {
  if (!serverKey) {
    return { x, y, villageName: null, playerName: null, allianceName: null, rallyUrl: null, mapUrl: null };
  }
  const village = await getVillageAt(serverKey, x, y);
  const mapUrl = getMapLink(serverKey, { x, y });
  if (!village) {
    return { x, y, villageName: null, playerName: null, allianceName: null, rallyUrl: null, mapUrl };
  }
  return {
    x,
    y,
    villageName: village.villageName,
    playerName: village.playerName,
    allianceName: village.allianceName || null,
    rallyUrl: getRallyPointLink(serverKey, village.targetMapId, SendType.reinforce),
    mapUrl,
  };
}

/** Worlds the scope has defense or push stats in, current world first. Feeds the world pickers. */
export function queryWorlds(scope: Scope): WorldInfo[] {
  return scopeWorlds(scope, [...getGuildStats(scope).contributions, ...getGuildPushStats(scope).contributions]);
}

/**
 * Server key for village names and links. Only the current world's map matches
 * its villages, so a past world shows bare coordinates.
 */
export function mapKeyForWorld(scope: Scope, worldId?: string): string | undefined {
  const serverKey = getScopeConfig(scope).serverKey;
  if (!worldId || worldId === currentWorld(scope).id) return serverKey;
  return undefined;
}

/** Defense leaderboard for a scope in one world (default: current). Numbers match `/stats leaderboard`. */
export function queryLeaderboard(scope: Scope, worldId?: string): LeaderboardQueryResult {
  const entries = getLeaderboard(scope, worldId);
  const accounts = accountLookup(scope.guildId);
  let totalTroops = 0;
  const rows: LeaderboardRow[] = entries.map((entry, idx) => {
    totalTroops += entry.totalTroops;
    return {
      rank: idx + 1,
      userId: entry.userId,
      account: accounts.get(entry.userId) ?? null,
      totalTroops: entry.totalTroops,
      villageCount: entry.villageCount,
    };
  });
  return {
    lastReset: getLastResetTime(scope, worldId),
    totalTroops,
    entries: rows,
  };
}

/** Defense stats for one member in a scope. Numbers match `/stats me` and `/stats user`. */
export async function queryUserStats(scope: Scope, userId: string, worldId?: string): Promise<UserStatsQueryResult> {
  const serverKey = mapKeyForWorld(scope, worldId);
  const stats = getUserStats(scope, userId, worldId);
  const account = getAccountForUser(scope.guildId, userId);
  const lastReset = getLastResetTime(scope, worldId);
  if (!stats) {
    return { userId, account, lastReset, totalTroops: 0, villageCount: 0, villages: [] };
  }
  const villages: UserStatsVillageRow[] = await Promise.all(
    stats.villages.map(async (v) => ({
      ...(await enrichCoords(serverKey, v.x, v.y)),
      troops: v.troops,
    }))
  );
  return {
    userId,
    account,
    lastReset,
    totalTroops: stats.totalTroops,
    villageCount: stats.villages.length,
    villages,
  };
}

/**
 * Defense collected across every village of one Travian player. Numbers match `/stats player`.
 * Current world only: the player and their villages come from the current map.
 */
export async function queryPlayerStats(scope: Scope, playerName: string): Promise<PlayerStatsQueryResult> {
  const serverKey = getScopeConfig(scope).serverKey;
  if (!serverKey) return { found: false, reason: "not-configured" };

  const playerData = await getPlayerByExactName(serverKey, playerName);
  if (!playerData) return { found: false, reason: "not-found" };

  const { player, villages } = playerData;
  let totalCollected = 0;
  const rows: PlayerStatsVillageRow[] = villages.map((v) => {
    const villageStats = getVillageStats(scope, v.x, v.y);
    const collected = villageStats?.totalTroops ?? 0;
    totalCollected += collected;
    return {
      x: v.x,
      y: v.y,
      villageId: v.villageId,
      targetMapId: v.targetMapId,
      villageName: v.villageName,
      population: v.population,
      collected,
      contributorCount: villageStats?.contributors.length ?? 0,
      rallyUrl: getRallyPointLink(serverKey, v.targetMapId, SendType.reinforce),
      mapUrl: getMapLink(serverKey, { x: v.x, y: v.y }),
    };
  });

  return {
    found: true,
    player: {
      playerId: player.playerId,
      playerName: player.playerName,
      allianceId: player.allianceId,
      allianceName: player.allianceName || null,
      totalPopulation: player.totalPopulation,
      villageCount: villages.length,
      tribe: villages[0] ? getTribeName(villages[0].tribe) : null,
    },
    totalCollected,
    villages: rows,
  };
}

/** All defended villages ranked by total troops. Numbers match `/stats stacks`. */
export async function queryAllVillageStats(scope: Scope, worldId?: string): Promise<AllVillagesQueryResult> {
  const serverKey = mapKeyForWorld(scope, worldId);
  const allVillages = getAllVillageStats(scope, worldId);
  const totalTroops = allVillages.reduce((sum, v) => sum + v.totalTroops, 0);
  const villages: AllVillageStatsRow[] = await Promise.all(
    allVillages.map(async (v, idx) => ({
      rank: idx + 1,
      ...(await enrichCoords(serverKey, v.x, v.y)),
      totalTroops: v.totalTroops,
      contributorCount: v.contributorCount,
    }))
  );
  return {
    lastReset: getLastResetTime(scope, worldId),
    totalTroops,
    villageCount: allVillages.length,
    villages,
  };
}

/** Contributors for one village. Numbers match `/stats village`. */
export async function queryVillageStats(
  scope: Scope,
  x: number,
  y: number,
  worldId?: string
): Promise<VillageDetailQueryResult> {
  const serverKey = mapKeyForWorld(scope, worldId);
  const stats = getVillageStats(scope, x, y, worldId);
  const accounts = accountLookup(scope.guildId);
  const village = await enrichCoords(serverKey, x, y);
  if (!stats) {
    return { ...village, totalTroops: 0, contributorCount: 0, contributors: [] };
  }
  return {
    ...village,
    totalTroops: stats.totalTroops,
    contributorCount: stats.contributors.length,
    contributors: stats.contributors.map((c) => ({
      userId: c.userId,
      account: accounts.get(c.userId) ?? null,
      troops: c.troops,
    })),
  };
}

/** Raw contribution rows of one world for time-series charts, optionally filtered by `[from, to]` ms timestamps. */
export function queryContributions(
  scope: Scope,
  range?: { from?: number; to?: number },
  worldId?: string
): ContributionsQueryResult {
  const accounts = accountLookup(scope.guildId);
  const from = range?.from;
  const to = range?.to;
  const contributions: ContributionRow[] = [];
  for (const c of getWorldContributions(scope, worldId)) {
    if (from !== undefined && c.timestamp < from) continue;
    if (to !== undefined && c.timestamp > to) continue;
    contributions.push({
      userId: c.userId,
      account: accounts.get(c.userId) ?? null,
      x: c.x,
      y: c.y,
      troops: c.troops,
      timestamp: c.timestamp,
    });
  }
  return {
    lastReset: getLastResetTime(scope, worldId),
    contributions,
  };
}
