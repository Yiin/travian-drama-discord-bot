import type { DatabaseSync } from "node:sqlite";

/** One JSON document per key (design D3). `data` is the JSON, `updated_at` is epoch ms. */
function docTable(table: string, key: string, extraColumns = ""): string {
  return `CREATE TABLE IF NOT EXISTS ${table} (
    ${key} TEXT PRIMARY KEY,${extraColumns}
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );`;
}

/**
 * Numbered schema migrations. Entry `i` takes the schema from version `i` to `i + 1`.
 * Append new entries; never edit one that has shipped.
 */
export const SCHEMA_MIGRATIONS: string[] = [
  [
    docTable("guild_config", "guild_id"),
    docTable("stack_queue", "scope_key"),
    docTable("def_calls", "scope_key"),
    docTable("push_requests", "scope_key"),
    docTable("scout_requests", "scope_key"),
    docTable("action_history", "scope_key"),
    docTable("defense_stats", "scope_key"),
    docTable("push_stats", "scope_key"),
    docTable("player_accounts", "guild_id"),
    docTable("reminders", "id", "\n    guild_id TEXT NOT NULL,"),
    "CREATE INDEX IF NOT EXISTS reminders_guild ON reminders (guild_id);",
    // Key is `<messageId>:<goingUserId>`; the two columns allow lookups by message.
    docTable("scout_notifications", "id", "\n    message_id TEXT NOT NULL,\n    going_user_id TEXT NOT NULL,"),
    "CREATE INDEX IF NOT EXISTS scout_notifications_message ON scout_notifications (message_id);",
    docTable("population_history", "server_key"),
    `CREATE TABLE IF NOT EXISTS web_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      avatar TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );`,
    "CREATE INDEX IF NOT EXISTS web_sessions_expires ON web_sessions (expires_at);",
  ].join("\n"),
  // Stats per game world (docs/web-dashboard/worlds.md).
  [
    docTable("worlds", "id", "\n    server_key TEXT NOT NULL,"),
    "CREATE INDEX IF NOT EXISTS worlds_server_key ON worlds (server_key);",
    // Each guild's server key when per-world stats began: stat rows written before then carry no key.
    `CREATE TABLE IF NOT EXISTS stats_server_keys (
      guild_id TEXT PRIMARY KEY,
      server_key TEXT NOT NULL
    );`,
    `INSERT OR IGNORE INTO stats_server_keys (guild_id, server_key)
      SELECT guild_id, json_extract(data, '$.serverKey') FROM guild_config
      WHERE json_extract(data, '$.serverKey') IS NOT NULL;`,
  ].join("\n"),
];

/** Creates `meta` and applies every schema migration past `meta.schema_version`, each in its own transaction. */
export function applySchema(database: DatabaseSync): void {
  database.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);");
  const row = database.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as
    | { value: string }
    | undefined;
  const current = row ? Number(row.value) : 0;
  if (current > SCHEMA_MIGRATIONS.length) {
    throw new Error(
      `drama.sqlite has schema version ${current}, newer than this build knows (${SCHEMA_MIGRATIONS.length}).`
    );
  }
  for (let version = current; version < SCHEMA_MIGRATIONS.length; version++) {
    database.exec("BEGIN IMMEDIATE");
    try {
      database.exec(SCHEMA_MIGRATIONS[version]);
      database
        .prepare(
          "INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
        )
        .run(String(version + 1));
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  }
}
