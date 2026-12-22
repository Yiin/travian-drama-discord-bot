import initSqlJs, { Database } from "sql.js";
import { escapeMarkdown } from "discord.js";
import fs from "fs";
import path from "path";
import https from "https";
import { captureSnapshot } from "./population-history";
import {
  classifyMapError,
  recordMapDownloadFailure,
  recordMapDownloadSuccess,
} from "./map-status";

let mapDataDirOverride: string | null = null;

export function getMapsDir(): string {
  return path.join(mapDataDirOverride ?? path.join(process.cwd(), "data"), "maps");
}

/** Point map storage at a different data folder (e.g. `.web-dev/data` in dev). Pass `null` to restore `<cwd>/data`. */
export function setMapDataDir(dataDir: string | null): void {
  mapDataDirOverride = dataDir;
  for (const db of dbCache.values()) {
    db.close();
  }
  dbCache.clear();
  lastUpdated.clear();
  lastFailedRefresh.clear();
}

// Helper to construct full URL from server key (e.g., "ts31.x3.europe" -> "https://ts31.x3.europe.travian.com")
export function getFullServerUrl(serverKey: string): string {
  return `https://${serverKey}.travian.com`;
}

export interface VillageData {
  targetMapId: number;
  x: number;
  y: number;
  tribe: number;
  villageId: number;
  playerId: number;
  villageName: string;
  playerName: string;
  allianceId: number;
  allianceName: string;
  population: number;
}

export const TRIBES: Record<number, string> = {
  1: "Romans",
  2: "Teutons",
  3: "Gauls",
  4: "Nature",
  5: "Natars",
  6: "Egyptians",
  7: "Huns",
  8: "Spartans",
  9: "Vikings",
};

/** Slot and name of each tribe's scout: slot 4 fills `troop[t4]` on the send form. */
export const SCOUT_UNITS: Readonly<Record<number, { slot: number; name: string }>> = {
  1: { slot: 4, name: "Equites Legati" },
  2: { slot: 4, name: "Scouts" },
  3: { slot: 3, name: "Pathfinders" },
  6: { slot: 4, name: "Sopdu Explorers" },
  7: { slot: 3, name: "Spotters" },
  8: { slot: 2, name: "Sentinels" },
  9: { slot: 4, name: "Heimdall's Eyes" },
};

const DOWNLOAD_TIMEOUT_MS = 15_000;
const REFRESH_RETRY_COOLDOWN_MS = 5 * 60 * 1000;

// In-memory database cache per server
const dbCache: Map<string, Database> = new Map();
const lastUpdated: Map<string, number> = new Map();
const lastFailedRefresh: Map<string, number> = new Map();
const inFlightUpdates: Map<string, Promise<void>> = new Map();

// sql.js instance
let SQL: initSqlJs.SqlJsStatic | null = null;

async function initSQL(): Promise<initSqlJs.SqlJsStatic> {
  if (!SQL) {
    SQL = await initSqlJs();
  }
  return SQL;
}

function ensureMapsDir(): void {
  const mapsDir = getMapsDir();
  if (!fs.existsSync(mapsDir)) {
    fs.mkdirSync(mapsDir, { recursive: true });
  }
}

function getServerHash(serverKey: string): string {
  // Use server key directly for file naming (replace dots with underscores)
  return serverKey.replace(/\./g, "_");
}

function getDbPath(serverUrl: string): string {
  return path.join(getMapsDir(), `${getServerHash(serverUrl)}.db`);
}

function getMetaPath(serverUrl: string): string {
  return path.join(getMapsDir(), `${getServerHash(serverUrl)}.meta.json`);
}

async function downloadMapSql(serverKey: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const fullUrl = getFullServerUrl(serverKey);
    const mapUrl = `${fullUrl}/map.sql`;

    const req = https.get(mapUrl, { timeout: DOWNLOAD_TIMEOUT_MS }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`Failed to download map.sql: HTTP ${res.statusCode}`));
        return;
      }

      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => resolve(data));
      res.on("error", reject);
    });

    req.on("timeout", () => {
      req.destroy(new Error(`Timed out downloading map.sql after ${DOWNLOAD_TIMEOUT_MS}ms`));
    });
    req.on("error", reject);
  });
}

function parseMapSql(sqlContent: string): VillageData[] {
  const villages: VillageData[] = [];
  const regex = /INSERT INTO [`']?x_world[`']? VALUES\s*\(([^)]+)\)/gi;

  let match;
  while ((match = regex.exec(sqlContent)) !== null) {
    try {
      const valuesStr = match[1];
      const values = parseValues(valuesStr);

      if (values.length >= 11) {
        const village: VillageData = {
          targetMapId: parseInt(values[0], 10),
          x: parseInt(values[1], 10),
          y: parseInt(values[2], 10),
          tribe: parseInt(values[3], 10),
          villageId: parseInt(values[4], 10),
          playerId: parseInt(values[6], 10),
          villageName: cleanString(values[5]),
          playerName: cleanString(values[7]),
          allianceId: parseInt(values[8], 10) || 0,
          allianceName: cleanString(values[9]),
          population: parseInt(values[10], 10),
        };
        villages.push(village);
      }
    } catch {
      // Skip malformed entries
    }
  }

  return villages;
}

function parseValues(valuesStr: string): string[] {
  const values: string[] = [];
  let current = "";
  let inQuote = false;
  let quoteChar = "";

  for (let i = 0; i < valuesStr.length; i++) {
    const char = valuesStr[i];

    if (!inQuote && (char === "'" || char === '"')) {
      inQuote = true;
      quoteChar = char;
    } else if (inQuote && char === quoteChar) {
      // Check for escaped quote
      if (i + 1 < valuesStr.length && valuesStr[i + 1] === quoteChar) {
        current += char;
        i++; // Skip next quote
      } else {
        inQuote = false;
        quoteChar = "";
      }
    } else if (!inQuote && char === ",") {
      values.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }

  if (current.trim()) {
    values.push(current.trim());
  }

  return values;
}

function cleanString(s: string): string {
  if (!s) return "";
  // Remove surrounding quotes and unescape
  s = s.trim();
  if ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"'))) {
    s = s.slice(1, -1);
  }
  return s.replace(/''/g, "'").replace(/""/g, '"');
}

async function createDatabase(villages: VillageData[]): Promise<Database> {
  const sql = await initSQL();
  const db = new sql.Database();

  db.run(`
    CREATE TABLE IF NOT EXISTS villages (
      targetMapId INTEGER PRIMARY KEY,
      x INTEGER NOT NULL,
      y INTEGER NOT NULL,
      tribe INTEGER,
      villageId INTEGER,
      playerId INTEGER,
      villageName TEXT,
      playerName TEXT,
      allianceId INTEGER,
      allianceName TEXT,
      population INTEGER
    )
  `);

  db.run("CREATE INDEX IF NOT EXISTS idx_coords ON villages (x, y)");

  const stmt = db.prepare(`
    INSERT OR REPLACE INTO villages
    (targetMapId, x, y, tribe, villageId, playerId, villageName, playerName, allianceId, allianceName, population)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const v of villages) {
    stmt.run([
      v.targetMapId,
      v.x,
      v.y,
      v.tribe,
      v.villageId,
      v.playerId,
      v.villageName,
      v.playerName,
      v.allianceId,
      v.allianceName,
      v.population,
    ]);
  }

  stmt.free();

  return db;
}

function saveDatabase(db: Database, serverUrl: string): void {
  ensureMapsDir();
  const data = db.export();
  const buffer = Buffer.from(data);
  fs.writeFileSync(getDbPath(serverUrl), buffer);

  // Save metadata
  const meta = { lastUpdated: Date.now() };
  fs.writeFileSync(getMetaPath(serverUrl), JSON.stringify(meta));
}

async function loadDatabase(serverUrl: string): Promise<Database | null> {
  const dbPath = getDbPath(serverUrl);
  const metaPath = getMetaPath(serverUrl);

  if (!fs.existsSync(dbPath) || !fs.existsSync(metaPath)) {
    return null;
  }

  try {
    const sql = await initSQL();
    const buffer = fs.readFileSync(dbPath);
    const db = new sql.Database(buffer);

    const meta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
    lastUpdated.set(serverUrl, meta.lastUpdated);

    return db;
  } catch {
    return null;
  }
}

function getMapSqlPath(serverKey: string, date: Date): string {
  const dateStr = date.toISOString().split("T")[0]; // YYYY-MM-DD
  return path.join(getMapsDir(), getServerHash(serverKey), `map-${dateStr}.sql`);
}

export function updateMapData(serverUrl: string): Promise<void> {
  const existing = inFlightUpdates.get(serverUrl);
  if (existing) return existing;

  const task = doUpdateMapData(serverUrl).finally(() => {
    inFlightUpdates.delete(serverUrl);
  });
  inFlightUpdates.set(serverUrl, task);
  return task;
}

async function doUpdateMapData(serverUrl: string): Promise<void> {
  console.log(`[MapData] Downloading map.sql from ${serverUrl}...`);

  try {
    const sqlContent = await downloadMapSql(serverUrl);
    console.log(`[MapData] Downloaded ${sqlContent.length} bytes`);

    const villages = parseMapSql(sqlContent);
    console.log(`[MapData] Parsed ${villages.length} villages`);

    if (villages.length === 0) {
      throw new Error(`No villages parsed from map.sql for ${serverUrl}`);
    }

    // Save raw SQL for record keeping
    const sqlPath = getMapSqlPath(serverUrl, new Date());
    const sqlDir = path.dirname(sqlPath);
    if (!fs.existsSync(sqlDir)) {
      fs.mkdirSync(sqlDir, { recursive: true });
    }
    fs.writeFileSync(sqlPath, sqlContent);
    console.log(`[MapData] Saved raw SQL to ${sqlPath}`);

    const db = await createDatabase(villages);

    // Close old database if exists
    const oldDb = dbCache.get(serverUrl);
    if (oldDb) {
      oldDb.close();
    }

    // Save and cache
    saveDatabase(db, serverUrl);
    dbCache.set(serverUrl, db);
    lastUpdated.set(serverUrl, Date.now());
    lastFailedRefresh.delete(serverUrl);

    // Capture population snapshot for history tracking
    captureSnapshot(serverUrl, villages);

    recordMapDownloadSuccess(serverUrl);
    console.log(`[MapData] Database updated for ${serverUrl}`);
  } catch (error) {
    recordMapDownloadFailure(serverUrl, error);
    throw error;
  }
}

async function getDatabase(serverUrl: string): Promise<Database | null> {
  // Check cache first
  if (dbCache.has(serverUrl)) {
    return dbCache.get(serverUrl)!;
  }

  // Try to load from disk
  const db = await loadDatabase(serverUrl);
  if (db) {
    dbCache.set(serverUrl, db);
    return db;
  }

  return null;
}

export async function getVillageAt(
  serverUrl: string,
  x: number,
  y: number
): Promise<VillageData | null> {
  const db = await getDatabase(serverUrl);
  if (!db) return null;

  const stmt = db.prepare("SELECT * FROM villages WHERE x = ? AND y = ?");
  stmt.bind([x, y]);

  if (stmt.step()) {
    const row = stmt.getAsObject() as Record<string, unknown>;
    stmt.free();

    return {
      targetMapId: row.targetMapId as number,
      x: row.x as number,
      y: row.y as number,
      tribe: row.tribe as number,
      villageId: row.villageId as number,
      playerId: row.playerId as number,
      villageName: row.villageName as string,
      playerName: row.playerName as string,
      allianceId: row.allianceId as number,
      allianceName: row.allianceName as string,
      population: row.population as number,
    };
  }

  stmt.free();
  return null;
}

export function needsRefresh(serverUrl: string): boolean {
  const updated = lastUpdated.get(serverUrl);
  if (!updated) {
    // Check metadata file
    const metaPath = getMetaPath(serverUrl);
    if (fs.existsSync(metaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
        lastUpdated.set(serverUrl, meta.lastUpdated);
        return Date.now() - meta.lastUpdated > 24 * 60 * 60 * 1000;
      } catch {
        return true;
      }
    }
    return true;
  }

  // Refresh if older than 24 hours
  return Date.now() - updated > 24 * 60 * 60 * 1000;
}

/** `eventType` values of the game's send form. */
export const SendType = { attack: 3, raid: 4, reinforce: 5 } as const;
export type SendType = (typeof SendType)[keyof typeof SendType];

/**
 * Opens the game's Send troops tab with the target filled in. `from` also switches to that
 * village and fills in troops; the form keeps a unit empty when the village has none of it.
 */
export function getRallyPointLink(
  serverKey: string,
  targetMapId: number,
  eventType: SendType,
  from?: { villageId: number; troops?: { slot: number; count: number } },
): string {
  // Name the building type, never the slot: many worlds redirect `build.php?id=39` to
  // `/building?id=16&inslot=39` and drop every other parameter.
  const village = from ? `newdid=${from.villageId}&` : "";
  const troops = from?.troops ? `&troop%5Bt${from.troops.slot}%5D=${from.troops.count}` : "";
  return `${getFullServerUrl(serverKey)}/build.php?${village}gid=16&tt=2&eventType=${eventType}&targetMapId=${targetMapId}${troops}`;
}

export function getMapLink(serverKey: string, position: { x: number; y: number }) {
  return `https://${serverKey}.travian.com/karte.php?x=${position.x}&y=${position.y}`
}

// Discord's client shows `[text](url)` in a bot message as raw text when the link text holds an
// emoji (only webhook messages may), a URL, or nothing visible. Backslash escapes are off inside
// link text, so markdown characters cannot be escaped there either. Rule read from the masked-link
// parser in the Discord web client, 2026-10.
const INVISIBLE = /\p{Cf}|\p{Zl}|\p{Zp}|\p{Cc}|[^\P{Zs} ]|[\u034F\u17B4\u17B5\u1160\u3164\uFFA0]/gu;
const UNLINKABLE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3|[[\]()*_~|`<>\\]|\/\/|www\./iu;

function canLinkName(name: string): boolean {
  return !UNLINKABLE.test(name) && name.replace(INVISIBLE, "").trim() !== "";
}

/**
 * Village name as a map link, then the coordinates: `[Name](maplink) (x|y)`.
 * A name Discord would not render as a link stays plain and the coordinates carry the link.
 */
export function villageLink(
  serverKey: string,
  position: { x: number; y: number },
  name: string,
  { bold = false } = {},
): string {
  if (!canLinkName(name)) {
    const plain = escapeMarkdown(name);
    return `${bold ? `**${plain}**` : plain} ${coordsLink(serverKey, position)}`;
  }
  const text = bold ? `**${name}**` : name;
  return `[${text}](${getMapLink(serverKey, position)}) (${position.x}|${position.y})`;
}

/** Coordinates as a map link: `[(x|y)](maplink)`. */
export function coordsLink(serverKey: string, position: { x: number; y: number }): string {
  return `[(${position.x}|${position.y})](${getMapLink(serverKey, position)})`;
}

/**
 * Format village display string for Discord messages.
 * Format: [(x|y)](maplink) **Village Name** (Player)
 */
export function formatVillageDisplay(
  serverKey: string,
  village: { x: number; y: number; villageName: string; playerName: string }
): string {
  return `${coordsLink(serverKey, village)} **${escapeMarkdown(village.villageName)}** (${escapeMarkdown(village.playerName)})`;
}

export function getTribeName(tribe: number): string {
  return TRIBES[tribe] || "Unknown";
}

export async function ensureMapData(serverUrl: string): Promise<boolean> {
  const db = await getDatabase(serverUrl);
  if (!db) {
    try {
      await updateMapData(serverUrl);
      return true;
    } catch (error) {
      const classified = classifyMapError(error);
      if (classified.kind === "unknown") {
        console.error(`[MapData] Failed to ensure map data for ${serverUrl}:`, error);
      } else {
        console.warn(`[MapData] ${serverUrl} unreachable (${classified.kind}: ${classified.code})`);
      }
      return false;
    }
  }

  if (needsRefresh(serverUrl)) {
    const lastFailed = lastFailedRefresh.get(serverUrl);
    if (lastFailed !== undefined && Date.now() - lastFailed < REFRESH_RETRY_COOLDOWN_MS) {
      return true;
    }
    try {
      await updateMapData(serverUrl);
    } catch (error) {
      lastFailedRefresh.set(serverUrl, Date.now());
      const classified = classifyMapError(error);
      if (classified.kind === "unknown") {
        console.warn(
          `[MapData] Failed to refresh map data for ${serverUrl}; using cached data:`,
          error
        );
      } else {
        console.warn(
          `[MapData] ${serverUrl} refresh failed (${classified.kind}: ${classified.code}); using cached data`
        );
      }
    }
  }

  return true;
}

export interface PlayerSearchResult {
  playerId: number;
  playerName: string;
  allianceId: number;
  allianceName: string;
  totalPopulation: number;
  villageCount: number;
}

/**
 * Search for players by name (case-insensitive partial match).
 * Returns aggregated stats per player.
 */
export async function searchPlayersByName(
  serverKey: string,
  playerName: string,
  limit = 25
): Promise<PlayerSearchResult[]> {
  const db = await getDatabase(serverKey);
  if (!db) return [];

  const searchLower = playerName.toLowerCase();

  // Group by playerName since it's unique in Travian
  // Use MAX for playerId/alliance in case of any data inconsistencies
  const stmt = db.prepare(`
    SELECT
      MAX(playerId) as playerId,
      playerName,
      MAX(allianceId) as allianceId,
      MAX(allianceName) as allianceName,
      SUM(population) as totalPopulation,
      COUNT(*) as villageCount
    FROM villages
    WHERE LOWER(playerName) LIKE ?
    GROUP BY LOWER(playerName)
    ORDER BY totalPopulation DESC
    LIMIT ?
  `);
  stmt.bind([`%${searchLower}%`, limit]);

  const results: PlayerSearchResult[] = [];
  while (stmt.step()) {
    const row = stmt.getAsObject() as Record<string, unknown>;
    results.push({
      playerId: row.playerId as number,
      playerName: row.playerName as string,
      allianceId: row.allianceId as number,
      allianceName: row.allianceName as string,
      totalPopulation: row.totalPopulation as number,
      villageCount: row.villageCount as number,
    });
  }
  stmt.free();

  return results;
}

/**
 * Get player by exact name (case-insensitive).
 * Returns player info and villages if found, null otherwise.
 */
export async function getPlayerByExactName(
  serverKey: string,
  playerName: string
): Promise<{ player: PlayerSearchResult; villages: VillageData[] } | null> {
  const db = await getDatabase(serverKey);
  if (!db) return null;

  const searchLower = playerName.toLowerCase();

  // Find exact match (case-insensitive)
  const playerStmt = db.prepare(`
    SELECT
      MAX(playerId) as playerId,
      playerName,
      MAX(allianceId) as allianceId,
      MAX(allianceName) as allianceName,
      SUM(population) as totalPopulation,
      COUNT(*) as villageCount
    FROM villages
    WHERE LOWER(playerName) = ?
    GROUP BY LOWER(playerName)
  `);
  playerStmt.bind([searchLower]);

  if (!playerStmt.step()) {
    playerStmt.free();
    return null;
  }

  const row = playerStmt.getAsObject() as Record<string, unknown>;
  playerStmt.free();

  const player: PlayerSearchResult = {
    playerId: row.playerId as number,
    playerName: row.playerName as string,
    allianceId: row.allianceId as number,
    allianceName: row.allianceName as string,
    totalPopulation: row.totalPopulation as number,
    villageCount: row.villageCount as number,
  };

  // Get all villages for this player
  const villagesStmt = db.prepare(
    "SELECT * FROM villages WHERE LOWER(playerName) = ? ORDER BY population DESC"
  );
  villagesStmt.bind([searchLower]);

  const villages: VillageData[] = [];
  while (villagesStmt.step()) {
    const vRow = villagesStmt.getAsObject() as Record<string, unknown>;
    villages.push({
      targetMapId: vRow.targetMapId as number,
      x: vRow.x as number,
      y: vRow.y as number,
      tribe: vRow.tribe as number,
      villageId: vRow.villageId as number,
      playerId: vRow.playerId as number,
      villageName: vRow.villageName as string,
      playerName: vRow.playerName as string,
      allianceId: vRow.allianceId as number,
      allianceName: vRow.allianceName as string,
      population: vRow.population as number,
    });
  }
  villagesStmt.free();

  return { player, villages };
}

/**
 * Get player by ID.
 * Returns player info if found, null otherwise.
 */
export async function getPlayerById(
  serverKey: string,
  playerId: number
): Promise<PlayerSearchResult | null> {
  const db = await getDatabase(serverKey);
  if (!db) return null;

  const stmt = db.prepare(`
    SELECT
      playerId,
      playerName,
      MAX(allianceId) as allianceId,
      MAX(allianceName) as allianceName,
      SUM(population) as totalPopulation,
      COUNT(*) as villageCount
    FROM villages
    WHERE playerId = ?
    GROUP BY playerId
  `);
  stmt.bind([playerId]);

  if (!stmt.step()) {
    stmt.free();
    return null;
  }

  const row = stmt.getAsObject() as Record<string, unknown>;
  stmt.free();

  return {
    playerId: row.playerId as number,
    playerName: row.playerName as string,
    allianceId: row.allianceId as number,
    allianceName: row.allianceName as string,
    totalPopulation: row.totalPopulation as number,
    villageCount: row.villageCount as number,
  };
}

/**
 * Get all villages for a specific player by ID.
 */
export async function getVillagesByPlayerId(
  serverKey: string,
  playerId: number
): Promise<VillageData[]> {
  const db = await getDatabase(serverKey);
  if (!db) return [];

  const stmt = db.prepare(
    "SELECT * FROM villages WHERE playerId = ? ORDER BY population DESC"
  );
  stmt.bind([playerId]);

  const villages: VillageData[] = [];
  while (stmt.step()) {
    const row = stmt.getAsObject() as Record<string, unknown>;
    villages.push({
      targetMapId: row.targetMapId as number,
      x: row.x as number,
      y: row.y as number,
      tribe: row.tribe as number,
      villageId: row.villageId as number,
      playerId: row.playerId as number,
      villageName: row.villageName as string,
      playerName: row.playerName as string,
      allianceId: row.allianceId as number,
      allianceName: row.allianceName as string,
      population: row.population as number,
    });
  }
  stmt.free();

  return villages;
}

/**
 * Get all villages for a specific player by name (case-insensitive).
 */
export async function getVillagesByPlayerName(
  serverKey: string,
  playerName: string
): Promise<VillageData[]> {
  const db = await getDatabase(serverKey);
  if (!db) return [];

  const stmt = db.prepare(
    "SELECT * FROM villages WHERE LOWER(playerName) = LOWER(?) ORDER BY population DESC"
  );
  stmt.bind([playerName]);

  const villages: VillageData[] = [];
  while (stmt.step()) {
    const row = stmt.getAsObject() as Record<string, unknown>;
    villages.push({
      targetMapId: row.targetMapId as number,
      x: row.x as number,
      y: row.y as number,
      tribe: row.tribe as number,
      villageId: row.villageId as number,
      playerId: row.playerId as number,
      villageName: row.villageName as string,
      playerName: row.playerName as string,
      allianceId: row.allianceId as number,
      allianceName: row.allianceName as string,
      population: row.population as number,
    });
  }
  stmt.free();

  return villages;
}
