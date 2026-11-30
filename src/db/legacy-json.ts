import fs from "fs";
import { docStore } from "./index";

/**
 * One store that used to live in a JSON file in `data/`. The migration reads the
 * file with `readLegacy`, writes it with `importLegacy`, and checks that
 * `exportLegacy` gives back a deep-equal document. The export tool writes
 * `exportLegacy()` back to the file for a rollback.
 */
export interface LegacyStore {
  /** Path under `data/`. */
  file: string;
  table: string;
  /** Parses the file the way the old loader did. Throws on anything the import must not accept. */
  readLegacy(filePath: string): unknown;
  /** Replaces every row of the table with the document. Runs inside the import transaction. */
  importLegacy(doc: unknown): void;
  /** The table as the old JSON document. */
  exportLegacy(): unknown;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readJsonFile(filePath: string): unknown {
  const raw = fs.readFileSync(filePath, "utf-8");
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`${filePath} is not valid JSON: ${(error as Error).message}`);
  }
}

/** A file shaped `{ [key]: document }`, stored as one row per key. */
function keyedDocuments(file: string, table: string, keyColumn: string): LegacyStore {
  const store = docStore<unknown>(table, keyColumn);
  return {
    file,
    table,
    readLegacy(filePath) {
      const doc = readJsonFile(filePath);
      if (!isPlainObject(doc)) throw new Error(`${filePath} must hold a JSON object.`);
      for (const [key, value] of Object.entries(doc)) {
        if (!isPlainObject(value)) throw new Error(`${filePath}: entry "${key}" must be a JSON object.`);
      }
      return doc;
    },
    importLegacy(doc) {
      store.clear();
      for (const [key, value] of Object.entries(doc as Record<string, unknown>)) store.put(key, value);
    },
    exportLegacy() {
      return Object.fromEntries(store.getAll());
    },
  };
}

/** Every store that has moved to SQLite. A store joins this list in the same change that converts it. */
export const LEGACY_STORES: LegacyStore[] = [
  keyedDocuments("guilds.json", "guild_config", "guild_id"),
  keyedDocuments("player-accounts.json", "player_accounts", "guild_id"),
];
