import fs from "fs";
import { docStore } from "./index";
import { expireActionHistory } from "../services/history-expiry";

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

interface LegacyRequestRecord {
  id?: number;
  createdAt?: number;
}

interface LegacyRequestDoc {
  nextId?: number;
  requests: LegacyRequestRecord[];
}

/**
 * Like `keyedDocuments`, plus the pre-id migration that defense-requests,
 * def-calls and push-requests used to run on first read. Assigns stable ids
 * in `readLegacy` and expires undo history inside `importLegacy` (which runs
 * inside the import transaction, after `action-history.json` has been loaded).
 */
function migratedRequestStore(
  file: string,
  table: string,
  options: { fillCreatedAt?: boolean } = {}
): LegacyStore {
  const base = keyedDocuments(file, table, "scope_key");
  const expiredScopesByDoc = new WeakMap<object, string[]>();

  return {
    file,
    table,
    readLegacy(filePath) {
      const doc = base.readLegacy(filePath) as Record<string, LegacyRequestDoc>;
      const expiredScopes: string[] = [];

      for (const [scopeKey, guild] of Object.entries(doc)) {
        if (!Array.isArray(guild.requests) || !guild.requests.every((r) => isPlainObject(r))) {
          throw new Error(`${filePath}: entry "${scopeKey}" must have a requests array of objects.`);
        }
        const requests = guild.requests as LegacyRequestRecord[];
        const missing = requests.some((r) => r.id === undefined);
        const missingCreatedAt = Boolean(options.fillCreatedAt) && requests.some((r) => r.createdAt === undefined);
        if (!missing && !missingCreatedAt && guild.nextId !== undefined) continue;

        if (missingCreatedAt) {
          for (const request of requests) {
            request.createdAt ??= Date.now();
          }
        }
        if (missing) {
          let next = 1;
          for (const request of requests) {
            request.id = next++;
          }
          expiredScopes.push(scopeKey);
        }
        const maxId = requests.reduce((max, r) => Math.max(max, r.id ?? 0), 0);
        guild.nextId = Math.max(guild.nextId ?? 1, maxId + 1);
      }

      expiredScopesByDoc.set(doc, expiredScopes);
      return doc;
    },
    importLegacy(doc) {
      base.importLegacy(doc);
      const expiredScopes = expiredScopesByDoc.get(doc as object) ?? [];
      for (const scopeKey of expiredScopes) {
        expireActionHistory(scopeKey, "expired by id migration");
      }
    },
    exportLegacy: base.exportLegacy,
  };
}

/** Every store that has moved to SQLite. A store joins this list in the same change that converts it. */
export const LEGACY_STORES: LegacyStore[] = [
  keyedDocuments("guilds.json", "guild_config", "guild_id"),
  keyedDocuments("player-accounts.json", "player_accounts", "guild_id"),
  // Request stores and undo history (action-history first so id migration can expire it)
  keyedDocuments("action-history.json", "action_history", "scope_key"),
  migratedRequestStore("defense-requests.json", "stack_queue", { fillCreatedAt: true }),
  migratedRequestStore("def-calls.json", "def_calls"),
  migratedRequestStore("push-requests.json", "push_requests"),
  keyedDocuments("scout-requests.json", "scout_requests", "scope_key"),
];
