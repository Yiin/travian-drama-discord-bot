import { mkdtempSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const originalCwd = process.cwd();
let dir: string;

const KEY = "ts31.x3.europe";
const G = "g1";
const scope = { guildId: G };
const DAY = 86_400_000;
const MAR = Date.UTC(2026, 2, 2, 12);
const NOV = Date.UTC(2026, 10, 16, 12);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "drama-worlds-"));
  mkdirSync(join(dir, "data"));
  process.chdir(dir);
  vi.resetModules();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(async () => {
  vi.useRealTimers();
  const { closeDb } = await import("../../db");
  closeDb();
  vi.restoreAllMocks();
  process.chdir(originalCwd);
});

async function load() {
  const worlds = await import("../worlds");
  const stats = await import("../stats");
  const push = await import("../push-stats");
  const config = await import("../../config/guild-config");
  return { ...worlds, ...stats, ...push, ...config };
}

/** Records a defense row at `at`. */
async function defenseAt(at: number, userId: string, troops: number) {
  const { recordContribution } = await load();
  vi.setSystemTime(at);
  recordContribution(scope, userId, 1, 2, troops);
}

describe("parseLobbyMetadata", () => {
  it("reads started worlds by key and skips bad or future entries", async () => {
    const { parseLobbyMetadata } = await load();
    const now = NOV + DAY;
    const starts = parseLobbyMetadata(
      [
        { start: NOV / 1000, metadata: { url: "https://ts31.x3.europe.travian.com/" } },
        { start: MAR / 1000, metadata: { url: "https://TS30.x3.america.travian.com" } },
        { start: (now + DAY) / 1000, metadata: { url: "https://ts5.x1.europe.travian.com/" } },
        { start: "soon", metadata: { url: "https://ts6.x1.europe.travian.com/" } },
        { start: NOV / 1000, metadata: { url: "https://example.com/" } },
        null,
      ],
      now
    );
    expect([...starts]).toEqual([
      ["ts31.x3.europe", NOV],
      ["ts30.x3.america", MAR],
    ]);
    expect(parseLobbyMetadata({ not: "an array" }).size).toBe(0);
  });

  it("syncLobbyWorlds records lobby starts and survives a failing lobby", async () => {
    const { syncLobbyWorlds, worldsOfKey } = await load();
    vi.setSystemTime(NOV + DAY);
    const ok = vi.fn(async () => new Response(JSON.stringify([{ start: NOV / 1000, metadata: { url: `https://${KEY}.travian.com/` } }])));
    expect(await syncLobbyWorlds([KEY], ok as unknown as typeof fetch)).toHaveLength(1);
    expect(worldsOfKey(KEY).map((w) => [w.startedAt, w.source])).toEqual([[NOV, "lobby"]]);

    const down = vi.fn(async () => new Response("", { status: 503 }));
    expect(await syncLobbyWorlds([KEY], down as unknown as typeof fetch)).toEqual([]);
    expect(worldsOfKey(KEY)).toHaveLength(1);
  });
});

describe("world detection", () => {
  it("a lobby start replaces a map estimate of the same round", async () => {
    const { registerWorld, worldsOfKey } = await load();
    const estimate = registerWorld(KEY, NOV + 2 * DAY, "map")!;
    expect(registerWorld(KEY, NOV + 2 * DAY, "map")).toBeNull();
    const corrected = registerWorld(KEY, NOV, "lobby")!;
    expect(corrected.id).toBe(estimate.id);
    expect(worldsOfKey(KEY).map((w) => [w.startedAt, w.source])).toEqual([[NOV, "lobby"]]);
    // A later map estimate inside the same round adds nothing.
    expect(registerWorld(KEY, NOV + 3 * DAY, "map")).toBeNull();
  });

  it("a population crash on the same key starts a new world", async () => {
    const { registerWorld, noteMapSnapshot, worldAt, setServerKey, currentWorld } = await load();
    setServerKey(G, KEY);
    registerWorld(KEY, MAR, "lobby");
    const before = NOV - DAY;
    // Small worlds and normal days are no reset.
    expect(noteMapSnapshot(KEY, { population: 500, timestamp: before }, 10, NOV)).toBeNull();
    expect(noteMapSnapshot(KEY, { population: 900_000, timestamp: before }, 880_000, NOV)).toBeNull();

    const fresh = noteMapSnapshot(KEY, { population: 900_000, timestamp: before }, 12_000, NOV)!;
    expect(fresh.source).toBe("map");
    expect(worldAt(KEY, NOV - 1).startedAt).toBe(MAR);
    expect(worldAt(KEY, NOV + 1).id).toBe(fresh.id);
    vi.setSystemTime(NOV + DAY);
    expect(currentWorld(scope).id).toBe(fresh.id);
    // The next day's snapshot is already inside the new world.
    expect(noteMapSnapshot(KEY, { population: 12_000, timestamp: NOV }, 1_000, NOV + DAY)).toBeNull();
  });
});

describe("stats per world", () => {
  async function seedTwoWorlds() {
    const { registerWorld, setServerKey } = await load();
    setServerKey(G, KEY);
    const mar = registerWorld(KEY, MAR, "lobby")!;
    const nov = registerWorld(KEY, NOV, "lobby")!;
    await defenseAt(MAR - 30 * DAY, "early", 50);
    await defenseAt(MAR + DAY, "alice", 100);
    await defenseAt(MAR + 2 * DAY, "bob", 200);
    await defenseAt(NOV + DAY, "alice", 7);
    vi.setSystemTime(NOV + 2 * DAY);
    return { mar, nov };
  }

  it("buckets rows by key and time, with an earlier world for rows before any start", async () => {
    const { mar, nov } = await seedTwoWorlds();
    const { queryWorlds } = await import("../../queries/stats");
    const worlds = queryWorlds(scope);
    expect(worlds.map((w) => [w.id, w.current])).toEqual([
      [nov.id, true],
      [mar.id, false],
      [`${KEY}@earlier`, false],
    ]);
    expect(worlds.map((w) => w.label)).toEqual([
      `${KEY}, started Nov 2026`,
      `${KEY}, started Mar 2026`,
      `${KEY}, before Mar 2026`,
    ]);
  });

  it("reads the current world by default and a past world by id", async () => {
    const { mar } = await seedTwoWorlds();
    const { getLeaderboard, getUserStats, resolveWorld } = await load();
    expect(getLeaderboard(scope).map((e) => [e.userId, e.totalTroops])).toEqual([["alice", 7]]);
    expect(getLeaderboard(scope, mar.id).map((e) => [e.userId, e.totalTroops])).toEqual([
      ["bob", 200],
      ["alice", 100],
    ]);
    expect(getLeaderboard(scope, `${KEY}@earlier`).map((e) => e.userId)).toEqual(["early"]);
    expect(getUserStats(scope, "alice", mar.id)?.totalTroops).toBe(100);
    expect(resolveWorld(scope, "nope@2020-01-01")).toBeNull();
    expect(getLeaderboard(scope, "nope@2020-01-01")).toEqual([]);
  });

  it("a reset clears the current world only", async () => {
    const { mar, nov } = await seedTwoWorlds();
    const { resetStats, getLeaderboard, getLastResetTime, getGuildStats } = await load();
    const resetAt = NOV + 3 * DAY;
    vi.setSystemTime(resetAt);
    resetStats(scope);
    expect(getLeaderboard(scope)).toEqual([]);
    expect(getLastResetTime(scope)).toBe(resetAt);
    expect(getLastResetTime(scope, mar.id)).toBe(MAR);
    expect(getLeaderboard(scope, mar.id)).toHaveLength(2);
    expect(getGuildStats(scope).contributions).toHaveLength(3);
    expect(getGuildStats(scope).worldResets).toEqual({ [nov.id]: resetAt });
  });

  it("a push reset clears the current world only", async () => {
    const { registerWorld, setServerKey, recordPushContribution, resetPushStats, getPushLeaderboard } = await load();
    setServerKey(G, KEY);
    const mar = registerWorld(KEY, MAR, "lobby")!;
    registerWorld(KEY, NOV, "lobby");
    vi.setSystemTime(MAR + DAY);
    recordPushContribution(scope, "Acc", 1, 1, 1000);
    vi.setSystemTime(NOV + DAY);
    recordPushContribution(scope, "Acc", 1, 1, 5);
    resetPushStats(scope);
    expect(getPushLeaderboard(scope)).toEqual([]);
    expect(getPushLeaderboard(scope, mar.id).map((e) => e.totalResources)).toEqual([1000]);
  });

  it("a new server key starts a new world and keeps the old key's rows apart", async () => {
    await seedTwoWorlds();
    const { setServerKey, getLeaderboard, currentWorld } = await load();
    setServerKey(G, "ts5.x1.europe");
    await defenseAt(NOV + 4 * DAY, "carol", 3);
    expect(currentWorld(scope).id).toBe("ts5.x1.europe@earlier");
    expect(getLeaderboard(scope).map((e) => e.userId)).toEqual(["carol"]);
  });
});

describe("schema migration 2", () => {
  it("adds worlds without touching stat rows, and every row lands in exactly one world", async () => {
    // A version-1 database, as prod has it before this change.
    const { SCHEMA_MIGRATIONS } = await import("../../db/schema");
    const file = join(dir, "data", "drama.sqlite");
    const v1 = new DatabaseSync(file);
    v1.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);");
    v1.exec(SCHEMA_MIGRATIONS[0]);
    v1.exec("INSERT INTO meta (key, value) VALUES ('schema_version', '1')");
    const put = (table: string, key: string, data: unknown) =>
      v1.prepare(`INSERT INTO ${table} VALUES (?, ?, ?)`).run(key, JSON.stringify(data), 0);
    put("guild_config", "g1", { serverKey: KEY });
    put("guild_config", "g2", { serverKey: "ts30.x3.america" });
    const rows = (n: number, start: number, step: number) =>
      Array.from({ length: n }, (_, i) => ({ userId: `u${i % 4}`, x: i, y: -i, troops: 10 + i, timestamp: start + i * step }));
    const g1 = { contributions: rows(40, MAR - 20 * DAY, 8 * DAY), lastReset: MAR - 40 * DAY };
    const g2 = { contributions: rows(25, MAR, DAY), lastReset: 0 };
    put("defense_stats", "g1", g1);
    put("defense_stats", "g2", g2);
    put("push_stats", "g1", { contributions: [{ accountName: "A", x: 0, y: 0, resources: 9, timestamp: MAR }], lastReset: 0 });
    const before = v1.prepare("SELECT scope_key, data FROM defense_stats ORDER BY scope_key").all();
    v1.close();

    const { db } = await import("../../db");
    const { registerWorld, worldsOfKey } = await load();
    expect((db().prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value).toBe(
      String(SCHEMA_MIGRATIONS.length)
    );
    expect(db().prepare("SELECT scope_key, data FROM defense_stats ORDER BY scope_key").all()).toEqual(before);
    expect(db().prepare("SELECT guild_id, server_key FROM stats_server_keys ORDER BY guild_id").all()).toEqual([
      { guild_id: "g1", server_key: KEY },
      { guild_id: "g2", server_key: "ts30.x3.america" },
    ]);
    expect(worldsOfKey(KEY)).toEqual([]);

    registerWorld(KEY, MAR, "lobby");
    registerWorld(KEY, NOV, "lobby");
    registerWorld("ts30.x3.america", NOV, "lobby");
    vi.setSystemTime(NOV + DAY);
    const { queryWorlds } = await import("../../queries/stats");
    const { getWorldContributions } = await load();
    for (const [guildId, doc] of [["g1", g1], ["g2", g2]] as const) {
      const s = { guildId };
      const worlds = queryWorlds(s);
      const perWorld = worlds.map((w) => getWorldContributions(s, w.id));
      expect(perWorld.flat()).toHaveLength(doc.contributions.length);
      expect(perWorld.flat().reduce((sum, r) => sum + r.troops, 0)).toBe(doc.contributions.reduce((sum, r) => sum + r.troops, 0));
    }
    // g1 spans the earlier world and March; g2's rows all predate its key's only start.
    expect(queryWorlds({ guildId: "g1" }).map((w) => w.id)).toEqual([worldsOfKey(KEY)[1].id, worldsOfKey(KEY)[0].id, `${KEY}@earlier`]);
    expect(queryWorlds({ guildId: "g2" }).map((w) => w.id)).toEqual([
      worldsOfKey("ts30.x3.america")[0].id,
      "ts30.x3.america@earlier",
    ]);
  });
});
