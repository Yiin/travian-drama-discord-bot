import { docStore } from "../db";
import { VillageData } from "./map-data";
import { noteMapSnapshot, worldAt } from "./worlds";

const MAX_HISTORY_DAYS = 7;

// --- Interfaces ---

export interface PlayerPopulationSnapshot {
  playerId: number;
  playerName: string;
  allianceId: number;
  allianceName: string;
  population: number;
  villageCount: number;
}

export interface DailySnapshot {
  date: string; // ISO date format: "2025-12-21"
  timestamp: number;
  players: PlayerPopulationSnapshot[];
}

export interface PopulationHistoryData {
  serverKey: string;
  snapshots: DailySnapshot[];
}

export interface PlayerPopulationTrend {
  date: string;
  population: number;
  villageCount: number;
}

export interface TrendDisplay {
  lines: string[];
  totalChange: number;
  changeDirection: "up" | "down" | "stable";
}

/** One row per server in `population_history`. Was `data/maps/<hash>.population-history.json`. */
const store = docStore<PopulationHistoryData>("population_history", "server_key");

function loadHistory(serverKey: string): PopulationHistoryData {
  return store.get(serverKey) ?? { serverKey, snapshots: [] };
}

// --- Core functions ---

/**
 * Creates a new daily snapshot from current village data.
 * Aggregates population by player.
 */
export function captureSnapshot(serverKey: string, villages: VillageData[]): void {
  const today = new Date().toISOString().split("T")[0]; // "2025-12-21"

  // Aggregate by playerId
  const playerMap = new Map<number, PlayerPopulationSnapshot>();

  for (const village of villages) {
    if (village.playerId === 0) continue; // Skip unoccupied/oases

    const existing = playerMap.get(village.playerId);
    if (existing) {
      existing.population += village.population;
      existing.villageCount += 1;
      // Update alliance info (use latest)
      existing.allianceId = village.allianceId;
      existing.allianceName = village.allianceName;
    } else {
      playerMap.set(village.playerId, {
        playerId: village.playerId,
        playerName: village.playerName,
        allianceId: village.allianceId,
        allianceName: village.allianceName,
        population: village.population,
        villageCount: 1,
      });
    }
  }

  const snapshot: DailySnapshot = {
    date: today,
    timestamp: Date.now(),
    players: Array.from(playerMap.values()),
  };

  // Map fallback for world starts: a population crash since the last snapshot means a new round.
  const previous = loadHistory(serverKey).snapshots.find((s) => s.date !== today);
  noteMapSnapshot(
    serverKey,
    previous && { population: totalPopulation(previous), timestamp: previous.timestamp },
    totalPopulation(snapshot),
    snapshot.timestamp
  );

  store.update(serverKey, (current) => {
    const history: PopulationHistoryData = current ?? { serverKey, snapshots: [] };

    // Remove existing snapshot for today (if re-running)
    const snapshots = history.snapshots.filter((s) => s.date !== today);

    // Add new snapshot
    snapshots.push(snapshot);

    // Sort by date descending (newest first)
    snapshots.sort((a, b) => b.date.localeCompare(a.date));

    // Prune older than MAX_HISTORY_DAYS
    return {
      serverKey: history.serverKey,
      snapshots: snapshots.slice(0, MAX_HISTORY_DAYS),
    };
  });

  console.log(`[PopulationHistory] Captured snapshot for ${serverKey}: ${playerMap.size} players`);
}

function totalPopulation(snapshot: DailySnapshot): number {
  return snapshot.players.reduce((sum, p) => sum + p.population, 0);
}

/** Snapshots of the server's current world only, newest first: a past round's population is no trend. */
function currentWorldSnapshots(serverKey: string): DailySnapshot[] {
  const since = worldAt(serverKey, Date.now()).startedAt ?? Number.NEGATIVE_INFINITY;
  return loadHistory(serverKey).snapshots.filter((s) => s.timestamp >= since);
}

/**
 * Gets population history for a specific player by ID.
 * Returns array of { date, population, villageCount } ordered newest first.
 */
export function getPlayerHistory(serverKey: string, playerId: number): PlayerPopulationTrend[] {
  const results: PlayerPopulationTrend[] = [];

  for (const snapshot of currentWorldSnapshots(serverKey)) {
    const player = snapshot.players.find((p) => p.playerId === playerId);
    if (player) {
      results.push({
        date: snapshot.date,
        population: player.population,
        villageCount: player.villageCount,
      });
    }
  }

  return results; // Already sorted newest first
}

/**
 * Gets population history for a specific player by name (case-insensitive).
 * Returns array of { date, population, villageCount } ordered newest first.
 */
export function getPlayerHistoryByName(serverKey: string, playerName: string): PlayerPopulationTrend[] {
  const results: PlayerPopulationTrend[] = [];
  const nameLower = playerName.toLowerCase();

  for (const snapshot of currentWorldSnapshots(serverKey)) {
    const player = snapshot.players.find((p) => p.playerName.toLowerCase() === nameLower);
    if (player) {
      results.push({
        date: snapshot.date,
        population: player.population,
        villageCount: player.villageCount,
      });
    }
  }

  return results; // Already sorted newest first
}

/**
 * Formats population trend for Discord embed display.
 */
export function formatPopulationTrend(trends: PlayerPopulationTrend[]): TrendDisplay {
  if (trends.length === 0) {
    return { lines: ["No historical data"], totalChange: 0, changeDirection: "stable" };
  }

  const lines: string[] = [];

  for (let i = 0; i < trends.length; i++) {
    const trend = trends[i];
    const prevTrend = trends[i + 1];

    let changeStr = "";
    if (prevTrend) {
      const diff = trend.population - prevTrend.population;
      if (diff > 0) changeStr = ` (+${diff.toLocaleString()})`;
      else if (diff < 0) changeStr = ` (${diff.toLocaleString()})`;
    }

    // Format date as DD.MM
    const [, month, day] = trend.date.split("-");
    const formattedDate = `${day}.${month}`;

    lines.push(
      `${formattedDate}: **${trend.population.toLocaleString()}** pop (${trend.villageCount} villages)${changeStr}`
    );
  }

  // Calculate total change
  const newest = trends[0];
  const oldest = trends[trends.length - 1];
  const totalChange = newest.population - oldest.population;
  const changeDirection = totalChange > 0 ? "up" : totalChange < 0 ? "down" : "stable";

  return { lines, totalChange, changeDirection };
}
