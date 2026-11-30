import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LegacyStore } from "../legacy-json";

const FIXTURES = join(__dirname, "fixtures");
const originalCwd = process.cwd();
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "drama-db-"));
  mkdirSync(join(dir, "data"));
  process.chdir(dir);
  vi.resetModules();
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  process.chdir(originalCwd);
});

const dataFile = (file: string) => join(dir, "data", file);
const fixture = (file: string) => JSON.parse(readFileSync(join(FIXTURES, file), "utf-8"));
const placeFixture = (file: string) => copyFileSync(join(FIXTURES, file), dataFile(file));
const backups = () => (existsSync(dataFile("backups")) ? readdirSync(dataFile("backups")) : []);

async function load() {
  const migrate = await import("../migrate");
  const legacy = await import("../legacy-json");
  const exportLegacy = (file: string) => legacy.LEGACY_STORES.find((s) => s.file === file)!.exportLegacy();
  return { ...migrate, ...legacy, exportLegacy };
}

/** Same module registry, as after a restart of the process on the same data volume. */
async function restart() {
  const { closeDb } = await import("../index");
  closeDb();
  vi.resetModules();
  return load();
}

describe("legacy import round trip", () => {
  it("imports guilds.json and keeps every guild-config read and the export unchanged", async () => {
    placeFixture("guilds.json");
    const { runMigrations, exportLegacy } = await load();
    const config = await import("../../config/guild-config");
    const before = fixture("guilds.json");

    const result = runMigrations();

    expect(result.imported).toEqual([{ file: "guilds.json", table: "guild_config", rows: 3 }]);
    expect(exportLegacy("guilds.json")).toEqual(before);
    for (const [guildId, value] of Object.entries(before)) expect(config.getGuildConfig(guildId)).toEqual(value);
    expect(config.getScopeConfig({ guildId: "1102334455667788990", confedId: "c1" }).defenseChannelId).toBe(
      "1102334455667789021"
    );
    expect(config.getAllConfiguredServers()).toEqual([
      { guildId: "1102334455667788990", serverKey: "ts31.x3.europe" },
      { guildId: "1202334455667788990", serverKey: "finals" },
    ]);
    // The file moved into the backup directory, next to a snapshot of the database
    expect(existsSync(dataFile("guilds.json"))).toBe(false);
    const backupDir = result.backupDir!;
    expect(JSON.parse(readFileSync(join(backupDir, "guilds.json"), "utf-8"))).toEqual(before);
    expect(existsSync(join(backupDir, "drama.sqlite"))).toBe(true);
  });

  it("imports player-accounts.json as is, including a guild saved before notPlaying existed", async () => {
    placeFixture("player-accounts.json");
    const { runMigrations, exportLegacy } = await load();
    const accounts = await import("../../services/player-accounts");
    const before = fixture("player-accounts.json");

    runMigrations();

    expect(exportLegacy("player-accounts.json")).toEqual(before);
    expect(accounts.getAccountForUser("1102334455667788990", "2102334455667788004")).toBe(
      'name with "quotes" and \\slash'
    );
    expect(accounts.getGuildPlayerData("1202334455667788990").notPlaying).toEqual([]);
    expect(accounts.getAllPlayers("1102334455667788990").map((p) => p.name)).toEqual([
      "Alpha",
      "Bravo Ünïcödé",
      "Ghost",
      'name with "quotes" and \\slash',
    ]);
  });

  it("does nothing on the second run", async () => {
    placeFixture("guilds.json");
    placeFixture("player-accounts.json");
    let mod = await load();
    expect(mod.runMigrations().imported).toHaveLength(2);
    const guilds = mod.exportLegacy("guilds.json");
    const accounts = mod.exportLegacy("player-accounts.json");

    mod = await restart();
    expect(mod.runMigrations()).toEqual({ imported: [] });
    expect(backups()).toHaveLength(1);
    expect(mod.exportLegacy("guilds.json")).toEqual(guilds);
    expect(mod.exportLegacy("player-accounts.json")).toEqual(accounts);
  });

  it("logs each import in meta.import_log and sets the schema version", async () => {
    placeFixture("guilds.json");
    const { runMigrations } = await load();
    const { db } = await import("../index");
    const { SCHEMA_MIGRATIONS } = await import("../schema");
    runMigrations();

    const meta = Object.fromEntries(
      (db().prepare("SELECT key, value FROM meta").all() as { key: string; value: string }[]).map((r) => [
        r.key,
        r.value,
      ])
    );
    expect(Number(meta.schema_version)).toBe(SCHEMA_MIGRATIONS.length);
    expect(JSON.parse(meta.import_log)).toEqual([
      expect.objectContaining({ files: [{ file: "guilds.json", table: "guild_config", rows: 3 }] }),
    ]);
  });
});

describe("import aborts", () => {
  it("leaves every file in place and the database empty when one file is corrupt", async () => {
    placeFixture("guilds.json");
    writeFileSync(dataFile("player-accounts.json"), '{"g1": {"accounts": {');
    const { runMigrations, exportLegacy } = await load();

    expect(() => runMigrations()).toThrow(/every file is still in data.*player-accounts\.json is not valid JSON/);

    expect(readFileSync(dataFile("guilds.json"), "utf-8")).toBe(readFileSync(join(FIXTURES, "guilds.json"), "utf-8"));
    expect(readFileSync(dataFile("player-accounts.json"), "utf-8")).toBe('{"g1": {"accounts": {');
    expect(exportLegacy("guilds.json")).toEqual({});
  });

  it("refuses JSON that is not an object of objects", async () => {
    writeFileSync(dataFile("guilds.json"), JSON.stringify({ g1: null }));
    writeFileSync(dataFile("player-accounts.json"), "[]");
    const { runMigrations } = await load();
    expect(() => runMigrations()).toThrow(/entry "g1" must be a JSON object/);
    expect(existsSync(dataFile("guilds.json"))).toBe(true);
    expect(existsSync(dataFile("player-accounts.json"))).toBe(true);
  });

  it("rolls back every table when one store does not read back equal", async () => {
    placeFixture("guilds.json");
    writeFileSync(dataFile("broken.json"), "{}");
    const { runMigrations, LEGACY_STORES, exportLegacy } = await load();
    const broken: LegacyStore = {
      file: "broken.json",
      table: "broken",
      readLegacy: () => ({ a: 1 }),
      importLegacy: () => {},
      exportLegacy: () => ({}),
    };

    expect(() => runMigrations([...LEGACY_STORES, broken])).toThrow(/broken\.json did not read back equal/);

    expect(exportLegacy("guilds.json")).toEqual({});
    expect(existsSync(dataFile("guilds.json"))).toBe(true);
    expect(existsSync(dataFile("broken.json"))).toBe(true);
  });
});

describe("rollback window", () => {
  it("re-imports a JSON file that reappears, after backing up the database", async () => {
    placeFixture("guilds.json");
    let mod = await load();
    mod.runMigrations();
    const config = await import("../../config/guild-config");
    config.setServerKey("1202334455667788990", "ts5.x1.arabics");
    const dbBefore = mod.exportLegacy("guilds.json");

    // The old image ran for a while and wrote its own guilds.json
    const fromOldImage = { "1402334455667788990": { serverKey: "ts20.x1.international" } };
    writeFileSync(dataFile("guilds.json"), JSON.stringify(fromOldImage));
    mod = await restart();
    const result = mod.runMigrations(undefined, new Date("2026-12-01T10:00:00.000Z"));

    expect(mod.exportLegacy("guilds.json")).toEqual(fromOldImage);
    expect(backups()).toHaveLength(2);
    const snapshot = new DatabaseSync(join(result.backupDir!, "drama.sqlite"), { readOnly: true });
    const rows = snapshot.prepare("SELECT guild_id, data FROM guild_config ORDER BY rowid").all() as {
      guild_id: string;
      data: string;
    }[];
    snapshot.close();
    expect(Object.fromEntries(rows.map((r) => [r.guild_id, JSON.parse(r.data)]))).toEqual(dbBefore);
  });

  it("exports to JSON and re-imports with no loss", async () => {
    placeFixture("guilds.json");
    placeFixture("player-accounts.json");
    let mod = await load();
    mod.runMigrations();
    const accounts = await import("../../services/player-accounts");
    accounts.setAccount("1302334455667788990", "u1", "Newcomer");
    const guilds = mod.exportLegacy("guilds.json");
    const players = mod.exportLegacy("player-accounts.json");

    const { exportJson } = await import("../export-json");
    const written = exportJson();
    expect(written).toEqual(mod.LEGACY_STORES.filter((s) => !s.exportFiles).map((s) => s.file));
    expect(JSON.parse(readFileSync(dataFile("guilds.json"), "utf-8"))).toEqual(guilds);
    expect(JSON.parse(readFileSync(dataFile("player-accounts.json"), "utf-8"))).toEqual(players);
    // A second export would overwrite files that are now the newest truth
    expect(() => exportJson()).toThrow(/data\/guilds\.json, data\/player-accounts\.json/);

    mod = await restart();
    expect(mod.runMigrations().imported).toHaveLength(written.length);
    expect(mod.exportLegacy("guilds.json")).toEqual(guilds);
    expect(mod.exportLegacy("player-accounts.json")).toEqual(players);
  });
});

describe("doc store and change bus", () => {
  it("emits one change per write, after commit, and none for a rolled-back transaction", async () => {
    const { docStore, transaction } = await import("../index");
    const { onChange } = await import("../changes");
    const store = docStore<{ n: number }>("guild_config", "guild_id");
    const seen: string[] = [];
    const stop = onChange((c) => seen.push(`${c.table}:${c.key}`));

    store.put("a", { n: 1 });
    expect(store.update("a", (cur) => ({ n: (cur?.n ?? 0) + 1 }))).toEqual({ n: 2 });
    transaction(() => {
      store.put("b", { n: 1 });
      expect(seen).toEqual(["guild_config:a", "guild_config:a"]);
    });
    expect(() =>
      transaction(() => {
        store.put("c", { n: 1 });
        throw new Error("boom");
      })
    ).toThrow("boom");
    store.delete("a");
    stop();
    store.put("d", { n: 1 });

    expect(seen).toEqual(["guild_config:a", "guild_config:a", "guild_config:b", "guild_config:a"]);
    expect([...store.getAll().keys()]).toEqual(["b", "d"]);
  });

  it("keeps the outer transaction when a nested one rolls back", async () => {
    const { docStore, transaction } = await import("../index");
    const store = docStore<number>("guild_config", "guild_id");
    transaction(() => {
      store.put("outer", 1);
      try {
        transaction(() => {
          store.put("inner", 2);
          throw new Error("inner");
        });
      } catch {
        // the outer transaction goes on
      }
    });
    expect(Object.fromEntries(store.getAll())).toEqual({ outer: 1 });
  });

  it("rejects an async function", async () => {
    const { docStore, transaction } = await import("../index");
    const store = docStore<number>("guild_config", "guild_id");
    expect(() =>
      transaction(async () => {
        store.put("x", 1);
      })
    ).toThrow(/synchronous/);
    expect(store.get("x")).toBeUndefined();
  });

  it("fills extra columns from the value", async () => {
    const { db, docStore } = await import("../index");
    const store = docStore<{ guildId: string }>("reminders", "id", { columns: (v) => ({ guild_id: v.guildId }) });
    store.put("7", { guildId: "g1" });
    store.put("7", { guildId: "g2" });
    expect(db().prepare("SELECT id, guild_id FROM reminders").all()).toEqual([{ id: "7", guild_id: "g2" }]);
  });

  it("refuses a database from a newer build", async () => {
    const { db, closeDb } = await import("../index");
    db().prepare("UPDATE meta SET value = '999' WHERE key = 'schema_version'").run();
    closeDb();
    expect(() => db()).toThrow(/schema version 999/);
  });
});
