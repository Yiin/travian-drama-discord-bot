import fs from "fs";
import path from "path";
import { db, docStore } from "./index";
import { expireActionHistory } from "../services/history-expiry";

/**
 * One store that used to live in a JSON file in `data/`. The migration reads the
 * file with `readLegacy`, writes it with `importLegacy`, and checks that
 * `exportLegacy` gives back a deep-equal document. The export tool writes
 * `exportLegacy()` back to the file for a rollback.
 */
export interface LegacyStore {
  /** Path under `data/`. For a multi-file store, a descriptive pattern such as `maps/*.population-history.json`. */
  file: string;
  table: string;
  /** Parses the file the way the old loader did. Throws on anything the import must not accept. */
  readLegacy(filePath: string): unknown;
  /** Replaces every row of the table with the document. Runs inside the import transaction. */
  importLegacy(doc: unknown): void;
  /** The table as the old JSON document. */
  exportLegacy(): unknown;
  /** Optional row count for import logs when `Object.keys(exported).length` is not the row count. */
  countRows?(exported: unknown): number;
  /**
   * Optional for stores spread across multiple files (e.g. `maps/*.population-history.json`).
   * Returns one single-file `LegacyStore` per matching file present in `dir`.
   */
  discoverFiles?(dir: string): LegacyStore[];
  /** Optional for multi-file stores: every `{ file, doc }` to write during `exportJson()`. */
  exportFiles?(): { file: string; doc: unknown }[];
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

// --- WD-STORE-AUX legacy store adapters ---

function remindersStore(): LegacyStore {
  const store = docStore<Record<string, unknown>>("reminders", "id", {
    columns: (reminder) => ({ guild_id: reminder.guildId as string }),
  });
  return {
    file: "reminders.json",
    table: "reminders",
    readLegacy(filePath) {
      const doc = readJsonFile(filePath);
      if (!isPlainObject(doc)) throw new Error(`${filePath} must hold a JSON object.`);
      if (typeof doc.nextId !== "number" || !Number.isFinite(doc.nextId)) {
        throw new Error(`${filePath}: nextId must be a number.`);
      }
      if (!Array.isArray(doc.reminders)) {
        throw new Error(`${filePath}: reminders must be an array.`);
      }
      for (let i = 0; i < doc.reminders.length; i++) {
        const item = doc.reminders[i];
        if (!isPlainObject(item) || typeof item.id !== "number" || typeof item.guildId !== "string") {
          throw new Error(`${filePath}: reminder at index ${i} must be an object with numeric id and string guildId.`);
        }
      }
      return doc;
    },
    importLegacy(doc) {
      const data = doc as { nextId: number; reminders: Record<string, unknown>[] };
      store.clear();
      for (const reminder of data.reminders) {
        store.put(String(reminder.id), reminder);
      }
      db()
        .prepare(
          "INSERT INTO meta (key, value) VALUES ('reminders_next_id', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
        )
        .run(String(data.nextId));
    },
    exportLegacy() {
      const row = db().prepare("SELECT value FROM meta WHERE key = 'reminders_next_id'").get() as
        | { value: string }
        | undefined;
      const nextId = row ? Number(row.value) : 1;
      return { nextId, reminders: Array.from(store.getAll().values()) };
    },
    countRows(exported) {
      return (exported as { reminders: unknown[] }).reminders.length;
    },
  };
}

function scoutNotificationsStore(): LegacyStore {
  const store = docStore<Record<string, unknown>>("scout_notifications", "id", {
    columns: (n) => ({
      message_id: n.messageId as string,
      going_user_id: n.goingUserId as string,
    }),
  });
  return {
    file: "scout-notifications.json",
    table: "scout_notifications",
    readLegacy(filePath) {
      const doc = readJsonFile(filePath);
      if (!Array.isArray(doc)) throw new Error(`${filePath} must hold a JSON array.`);
      for (let i = 0; i < doc.length; i++) {
        const item = doc[i];
        if (!isPlainObject(item) || typeof item.messageId !== "string" || typeof item.goingUserId !== "string") {
          throw new Error(
            `${filePath}: entry at index ${i} must be an object with string messageId and goingUserId.`
          );
        }
      }
      return doc;
    },
    importLegacy(doc) {
      store.clear();
      for (const notification of doc as Record<string, unknown>[]) {
        store.put(`${notification.messageId}:${notification.goingUserId}`, notification);
      }
    },
    exportLegacy() {
      return Array.from(store.getAll().values());
    },
    countRows(exported) {
      return (exported as unknown[]).length;
    },
  };
}

interface PopulationHistoryDoc {
  serverKey: string;
  snapshots: unknown[];
}

function readPopulationHistoryFile(filePath: string): PopulationHistoryDoc {
  const doc = readJsonFile(filePath);
  if (!isPlainObject(doc)) throw new Error(`${filePath} must hold a JSON object.`);
  if (typeof doc.serverKey !== "string" || doc.serverKey.length === 0) {
    throw new Error(`${filePath}: serverKey must be a non-empty string.`);
  }
  if (!Array.isArray(doc.snapshots)) {
    throw new Error(`${filePath}: snapshots must be an array.`);
  }
  for (let i = 0; i < doc.snapshots.length; i++) {
    if (!isPlainObject(doc.snapshots[i])) {
      throw new Error(`${filePath}: snapshot at index ${i} must be a JSON object.`);
    }
  }
  return doc as unknown as PopulationHistoryDoc;
}

function populationHistoryStore(): LegacyStore {
  const store = docStore<PopulationHistoryDoc>("population_history", "server_key");
  return {
    file: "maps/*.population-history.json",
    table: "population_history",
    readLegacy: readPopulationHistoryFile,
    importLegacy(doc) {
      const data = doc as PopulationHistoryDoc;
      store.put(data.serverKey, data);
    },
    exportLegacy() {
      return Object.fromEntries(store.getAll());
    },
    discoverFiles(dir) {
      const mapsDir = path.join(dir, "maps");
      if (!fs.existsSync(mapsDir)) return [];
      const names = fs
        .readdirSync(mapsDir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".population-history.json"))
        .map((entry) => entry.name)
        .sort();
      const seenKeys = new Map<string, string>();
      return names.map((name) => {
        let importedKey: string | undefined;
        return {
          file: `maps/${name}`,
          table: "population_history",
          readLegacy(filePath) {
            const doc = readPopulationHistoryFile(filePath);
            const duplicate = seenKeys.get(doc.serverKey);
            if (duplicate) {
              throw new Error(`${filePath}: duplicate serverKey "${doc.serverKey}" (already in ${duplicate}).`);
            }
            seenKeys.set(doc.serverKey, filePath);
            return doc;
          },
          importLegacy(doc) {
            const data = doc as PopulationHistoryDoc;
            importedKey = data.serverKey;
            store.put(data.serverKey, data);
          },
          exportLegacy() {
            return importedKey ? store.get(importedKey) : undefined;
          },
          countRows: () => 1,
        };
      });
    },
    exportFiles() {
      return Array.from(store.getAll().values()).map((data) => ({
        file: `maps/${data.serverKey.replace(/\./g, "_")}.population-history.json`,
        doc: data,
      }));
    },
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
  // Aux stores (stats, reminders, scout notifications, population history)
  keyedDocuments("stats.json", "defense_stats", "scope_key"),
  keyedDocuments("push-stats.json", "push_stats", "scope_key"),
  remindersStore(),
  scoutNotificationsStore(),
  populationHistoryStore(),
];
