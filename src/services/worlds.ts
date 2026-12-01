import { getAllConfiguredServers, getGuildConfig } from "../config/guild-config";
import { Scope } from "../config/scope";
import { db, docStore } from "../db";

/**
 * Game worlds: a server key plus the time that round started (docs/web-dashboard/worlds.md).
 * A stat row belongs to the latest world of its key that started at or before the row's time.
 */

export type WorldSource = "lobby" | "map";

export interface StoredWorld {
  id: string;
  serverKey: string;
  startedAt: number;
  source: WorldSource;
}

/** A world as the bot shows it. `startedAt` is null for a key's "earlier" world. */
export interface World {
  id: string;
  serverKey: string;
  startedAt: number | null;
}

export interface WorldInfo extends World {
  label: string;
  current: boolean;
}

/** Rows that carry a server key and a time: defense and push contributions. */
export interface WorldStamped {
  serverKey?: string;
  timestamp: number;
}

export const LOBBY_METADATA_URL = "https://lobby.legends.travian.com/api/metadata";
/** A map-estimated start this close after a lobby start is the same round. */
const MAP_ESTIMATE_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
/** A population drop below this share of the previous snapshot means a new round. */
const RESET_POPULATION_SHARE = 0.25;
/** Ignore drops on tiny worlds, where a few deleted accounts look like a reset. */
const RESET_MIN_PREVIOUS_POPULATION = 1000;

const store = docStore<StoredWorld>("worlds", "id", {
  columns: (world) => ({ server_key: world.serverKey }),
});

function earlierId(serverKey: string): string {
  return `${serverKey}@earlier`;
}

/** Dated worlds of one key, oldest first. */
export function worldsOfKey(serverKey: string): StoredWorld[] {
  const rows = db().prepare("SELECT data FROM worlds WHERE server_key = ?").all(serverKey) as { data: string }[];
  return rows.map((row) => JSON.parse(row.data) as StoredWorld).sort((a, b) => a.startedAt - b.startedAt);
}

function worldAtIn(serverKey: string, dated: StoredWorld[], time: number): World {
  for (let i = dated.length - 1; i >= 0; i--) {
    if (dated[i].startedAt <= time) return { id: dated[i].id, serverKey, startedAt: dated[i].startedAt };
  }
  return { id: earlierId(serverKey), serverKey, startedAt: null };
}

/** The world of `serverKey` that was running at `time`. */
export function worldAt(serverKey: string, time: number): World {
  return worldAtIn(serverKey, worldsOfKey(serverKey), time);
}

/** The guild's server key for stat rows written before per-world stats began. */
function baseServerKey(guildId: string): string {
  const row = db().prepare("SELECT server_key FROM stats_server_keys WHERE guild_id = ?").get(guildId) as
    | { server_key: string }
    | undefined;
  return row?.server_key ?? getGuildConfig(guildId).serverKey ?? "";
}

/** The server key a new stat row in this guild carries. Empty when the guild has none set. */
export function currentServerKey(guildId: string): string {
  return getGuildConfig(guildId).serverKey ?? "";
}

/** The scope's current world: the running world of the guild's server key. */
export function currentWorld(scope: Scope, now = Date.now()): World {
  return worldAt(currentServerKey(scope.guildId), now);
}

/**
 * Returns a function that maps a stat row to its world id. It loads each key's
 * worlds once, so callers can run it over every row of a store.
 */
export function worldResolver(guildId: string): (row: WorldStamped) => string {
  const cache = new Map<string, StoredWorld[]>();
  let base: string | undefined;
  return (row) => {
    const key = row.serverKey ?? (base ??= baseServerKey(guildId));
    let dated = cache.get(key);
    if (!dated) {
      dated = worldsOfKey(key);
      cache.set(key, dated);
    }
    return worldAtIn(key, dated, row.timestamp).id;
  };
}

/** Keeps the rows of one world. */
export function rowsInWorld<T extends WorldStamped>(guildId: string, rows: T[], worldId: string): T[] {
  const worldOf = worldResolver(guildId);
  return rows.filter((row) => worldOf(row) === worldId);
}

/** Parses a world id into its key and start; null when the id is malformed or unknown. */
export function findWorld(worldId: string): World | null {
  const at = worldId.lastIndexOf("@");
  if (at < 0) return null;
  const serverKey = worldId.slice(0, at);
  if (worldId.slice(at + 1) === "earlier") return { id: worldId, serverKey, startedAt: null };
  const stored = store.get(worldId);
  return stored ? { id: stored.id, serverKey: stored.serverKey, startedAt: stored.startedAt } : null;
}

/**
 * The world a read asks for: the given id, or the scope's current world when
 * the id is empty. Null when the id names no world.
 */
export function resolveWorld(scope: Scope, worldId?: string | null): World | null {
  if (!worldId) return currentWorld(scope);
  return findWorld(worldId);
}

/** Time range `[from, to)` of a world; `to` is the next world's start. */
export function worldRange(world: World): { from: number; to: number } {
  const dated = worldsOfKey(world.serverKey);
  const from = world.startedAt ?? Number.NEGATIVE_INFINITY;
  const next = dated.find((w) => w.startedAt > from);
  return { from, to: next?.startedAt ?? Number.POSITIVE_INFINITY };
}

/** When a world's stats start in one stats document: its last reset, else the legacy reset time inside the world, else its start. */
export function worldSince(stats: { lastReset: number; worldResets?: Record<string, number> } | undefined, world: World): number {
  const reset = stats?.worldResets?.[world.id];
  if (reset !== undefined) return reset;
  const { from, to } = worldRange(world);
  if (stats && stats.lastReset >= from && stats.lastReset < to) return stats.lastReset;
  return world.startedAt ?? 0;
}

function monthYear(time: number): string {
  return new Date(time).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

/** "ts31.x3.europe, started Mar 2026". */
export function worldLabel(world: World): string {
  const key = world.serverKey || "No game server";
  if (world.startedAt !== null) return `${key}, started ${monthYear(world.startedAt)}`;
  const first = world.serverKey ? worldsOfKey(world.serverKey)[0] : undefined;
  return first ? `${key}, before ${monthYear(first.startedAt)}` : `${key}, start unknown`;
}

/**
 * Worlds the scope has stats in, plus its current world, newest first.
 * `rows` are every stat row of the scope (defense and push).
 */
export function scopeWorlds(scope: Scope, rows: WorldStamped[], now = Date.now()): WorldInfo[] {
  const current = currentWorld(scope, now);
  const worldOf = worldResolver(scope.guildId);
  const ids = new Set<string>([current.id]);
  for (const row of rows) ids.add(worldOf(row));
  const worlds = [...ids].map((id) => (id === current.id ? current : findWorld(id))).filter((w): w is World => !!w);
  worlds.sort((a, b) => {
    if (a.id === current.id) return -1;
    if (b.id === current.id) return 1;
    return (b.startedAt ?? Number.NEGATIVE_INFINITY) - (a.startedAt ?? Number.NEGATIVE_INFINITY);
  });
  return worlds.map((w) => ({ ...w, label: worldLabel(w), current: w.id === current.id }));
}

function dayId(serverKey: string, time: number): string {
  return `${serverKey}@${new Date(time).toISOString().slice(0, 10)}`;
}

/**
 * Records that a round of `serverKey` started at `startedAt`. A lobby start
 * replaces a map estimate of the same round; an exact repeat changes nothing.
 * Returns the world, or null when nothing changed.
 */
export function registerWorld(serverKey: string, startedAt: number, source: WorldSource): StoredWorld | null {
  const dated = worldsOfKey(serverKey);
  if (dated.some((w) => w.startedAt === startedAt)) return null;
  if (source === "lobby") {
    const estimate = dated.find(
      (w) => w.source === "map" && w.startedAt >= startedAt && w.startedAt - startedAt <= MAP_ESTIMATE_WINDOW_MS
    );
    if (estimate) {
      const corrected: StoredWorld = { ...estimate, startedAt, source };
      store.put(corrected.id, corrected);
      return corrected;
    }
  } else if (dated.some((w) => w.startedAt <= startedAt && startedAt - w.startedAt <= MAP_ESTIMATE_WINDOW_MS)) {
    // The lobby (or an earlier estimate) already knows a start close before this one.
    return null;
  }
  let id = dayId(serverKey, startedAt);
  if (store.get(id)) id = `${id}-${startedAt}`;
  const world: StoredWorld = { id, serverKey, startedAt, source };
  store.put(id, world);
  console.log(`[Worlds] ${serverKey}: new world ${id} (${source}).`);
  return world;
}

interface LobbyWorld {
  start?: unknown;
  metadata?: { url?: unknown };
}

/** `https://ts30.x3.europe.travian.com/` → `ts30.x3.europe`. */
export function serverKeyFromUrl(url: string): string | null {
  const match = /^https?:\/\/([a-z0-9.-]+)\.travian\.com\/?$/i.exec(url.trim());
  return match ? match[1].toLowerCase() : null;
}

/** Lobby starts (ms) by server key, from the lobby metadata answer. Ignores entries it cannot read. */
export function parseLobbyMetadata(body: unknown, now = Date.now()): Map<string, number> {
  const starts = new Map<string, number>();
  if (!Array.isArray(body)) return starts;
  for (const entry of body as LobbyWorld[]) {
    const url = entry?.metadata?.url;
    const start = entry?.start;
    if (typeof url !== "string" || typeof start !== "number" || !Number.isFinite(start) || start <= 0) continue;
    const key = serverKeyFromUrl(url);
    const startedAt = start * 1000;
    if (key && startedAt <= now) starts.set(key, startedAt);
  }
  return starts;
}

/**
 * Reads world starts from the Travian lobby and records the ones for `serverKeys`
 * (default: every configured key). Never throws: a failure only logs, and the map
 * fallback still works.
 */
export async function syncLobbyWorlds(
  serverKeys?: string[],
  fetchImpl: typeof fetch = fetch
): Promise<StoredWorld[]> {
  const keys = new Set(serverKeys ?? getAllConfiguredServers().map((s) => s.serverKey));
  if (keys.size === 0) return [];
  try {
    const response = await fetchImpl(LOBBY_METADATA_URL, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const starts = parseLobbyMetadata(await response.json());
    const changed: StoredWorld[] = [];
    for (const key of keys) {
      const startedAt = starts.get(key);
      if (startedAt === undefined) continue;
      const world = registerWorld(key, startedAt, "lobby");
      if (world) changed.push(world);
    }
    return changed;
  } catch (error) {
    console.warn(`[Worlds] Travian lobby unavailable (${(error as Error).message}); keeping known worlds.`);
    return [];
  }
}

/**
 * Map fallback: a population crash between two daily snapshots of one key
 * means a new round. Records a world that starts at `at` and returns it.
 */
export function noteMapSnapshot(
  serverKey: string,
  previous: { population: number; timestamp: number } | undefined,
  population: number,
  at = Date.now()
): StoredWorld | null {
  if (!previous || previous.population < RESET_MIN_PREVIOUS_POPULATION) return null;
  if (population >= previous.population * RESET_POPULATION_SHARE) return null;
  // A world that started after the previous snapshot already explains the drop.
  const running = worldAt(serverKey, at).startedAt;
  if (running !== null && running > previous.timestamp) return null;
  return registerWorld(serverKey, at, "map");
}
