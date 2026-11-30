import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import type { Client } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedLegacyJson } from "../../__tests__/helpers/legacy-data";

const FIXTURES = join(__dirname, "fixtures");
const originalCwd = process.cwd();
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "drama-aux-"));
  mkdirSync(join(dir, "data"));
  process.chdir(dir);
  vi.resetModules();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  vi.useRealTimers();
  try {
    const { closeDb } = await import("../index");
    closeDb();
  } catch {
    // ignore
  }
  vi.restoreAllMocks();
  process.chdir(originalCwd);
});

const dataFile = (file: string) => join(dir, "data", file);
const fixture = (file: string) => JSON.parse(readFileSync(join(FIXTURES, file), "utf-8"));
const placeFixture = (file: string) => {
  const target = dataFile(file);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(join(FIXTURES, file), target);
};

async function load() {
  const migrate = await import("../migrate");
  const legacy = await import("../legacy-json");
  const exportLegacy = (file: string) => legacy.LEGACY_STORES.find((s) => s.file === file)!.exportLegacy();
  return { ...migrate, ...legacy, exportLegacy };
}

async function restart() {
  const { closeDb } = await import("../index");
  closeDb();
  vi.resetModules();
  return load();
}

function fakeClient(send = vi.fn().mockResolvedValue(undefined)) {
  const channel = { send };
  const fetch = vi.fn().mockResolvedValue(channel);
  return { client: { channels: { fetch } } as unknown as Client, send, fetch };
}

describe("aux stores legacy import, reads, writes and export round trip", () => {
  it("imports stats.json into defense_stats and keeps every read/write and export equal", async () => {
    placeFixture("stats.json");
    const { runMigrations, exportLegacy } = await load();
    const stats = await import("../../services/stats");
    const before = fixture("stats.json");

    const result = runMigrations();

    expect(result.imported).toEqual([{ file: "stats.json", table: "defense_stats", rows: 2 }]);
    expect(exportLegacy("stats.json")).toEqual(before);
    expect(existsSync(dataFile("stats.json"))).toBe(false);

    const mainScope = { guildId: "1102334455667788990" };
    const confedScope = { guildId: "1102334455667788990", confedId: "c1" };
    expect(stats.getLeaderboard(mainScope)).toEqual([
      { userId: "2102334455667788001", totalTroops: 5500, villageCount: 2 },
      { userId: "2102334455667788002", totalTroops: 1500, villageCount: 1 },
    ]);
    expect(stats.getUserStats(mainScope, "2102334455667788001")?.totalTroops).toBe(5500);
    expect(stats.getVillageStats(mainScope, -12, 45)?.totalTroops).toBe(5000);
    expect(stats.getAllVillageStats(confedScope)).toEqual([
      { x: 5, y: 5, totalTroops: 800, contributorCount: 1 },
    ]);
    expect(stats.getLastResetTime(mainScope)).toBe(1765900000000);

    // Mutate and undo
    stats.recordContribution(mainScope, "2102334455667788002", 1, 2, 400);
    expect(stats.getUserStats(mainScope, "2102334455667788002")?.totalTroops).toBe(1900);
    expect(stats.removeContribution(mainScope, "2102334455667788002", 1, 2, 400)).toBe(true);
    expect(stats.removeContribution(mainScope, "2102334455667788002", 1, 2, 999)).toBe(false);
    expect(exportLegacy("stats.json")).toEqual(before);

    stats.resetStats(confedScope);
    expect(stats.getLeaderboard(confedScope)).toEqual([]);
  });

  it("imports push-stats.json into push_stats and keeps every read/write and export equal", async () => {
    placeFixture("push-stats.json");
    const { runMigrations, exportLegacy } = await load();
    const pushStats = await import("../../services/push-stats");
    const before = fixture("push-stats.json");

    const result = runMigrations();

    expect(result.imported).toEqual([{ file: "push-stats.json", table: "push_stats", rows: 2 }]);
    expect(exportLegacy("push-stats.json")).toEqual(before);
    expect(existsSync(dataFile("push-stats.json"))).toBe(false);

    const mainScope = { guildId: "1102334455667788990" };
    const confedScope = { guildId: "1102334455667788990", confedId: "c1" };
    expect(pushStats.getPushLeaderboard(mainScope)).toEqual([
      { accountName: "Alpha", totalResources: 450000, villageCount: 2 },
      { accountName: "Bravo Ünïcödé", totalResources: 250000, villageCount: 1 },
    ]);
    expect(pushStats.getPlayerPushStats(mainScope, "Alpha")?.totalResources).toBe(450000);
    expect(pushStats.getVillagePushStats(mainScope, 10, -20)?.totalResources).toBe(750000);
    expect(pushStats.getPushLastResetTime(confedScope)).toBe(1765950000000);

    // Mutate and test edit / transfer / rename / remove
    pushStats.recordPushContribution(mainScope, "Solo", 9, 9, 100000);
    expect(pushStats.removePushContribution(mainScope, "Solo", 9, 9, 100000)).toBe(true);
    expect(exportLegacy("push-stats.json")).toEqual(before);

    expect(pushStats.editGlobalStats(mainScope, "Alpha", 500000)).toEqual({
      success: true,
      previousAmount: 450000,
    });
    expect(pushStats.getPlayerPushStats(mainScope, "Alpha")?.totalResources).toBe(500000);

    expect(pushStats.transferGlobalStats(mainScope, "Bravo Ünïcödé", "Alpha")).toEqual({
      success: true,
      transferredAmount: 250000,
    });
    expect(pushStats.getPlayerPushStats(mainScope, "Alpha")?.totalResources).toBe(750000);
    expect(pushStats.renameAccountInPushStats(confedScope, "Solo", "SoloRenamed")).toBe(1);
    expect(pushStats.getPlayerPushStats(confedScope, "SoloRenamed")?.totalResources).toBe(120000);
  });

  it("imports reminders.json into reminders + meta.reminders_next_id and exports equal", async () => {
    placeFixture("reminders.json");
    const { runMigrations, exportLegacy } = await load();
    const reminders = await import("../../services/reminder-scheduler");
    const { db } = await import("../index");
    const before = fixture("reminders.json");

    const result = runMigrations();

    expect(result.imported).toEqual([{ file: "reminders.json", table: "reminders", rows: 2 }]);
    expect(exportLegacy("reminders.json")).toEqual(before);
    expect(existsSync(dataFile("reminders.json"))).toBe(false);

    // Verify guild_id column and meta.reminders_next_id are populated
    expect(db().prepare("SELECT id, guild_id FROM reminders ORDER BY rowid").all()).toEqual([
      { id: "1", guild_id: "1102334455667788990" },
      { id: "4", guild_id: "1202334455667788990" },
    ]);
    expect(db().prepare("SELECT value FROM meta WHERE key = 'reminders_next_id'").get()).toEqual({
      value: "5",
    });

    expect(reminders.getRemindersForGuild("1102334455667788990")).toEqual([before.reminders[0]]);
    expect(reminders.getRemindersForGuild("1202334455667788990")).toEqual([before.reminders[1]]);

    // Adding a reminder allocates nextId (5) and advances meta to 6
    const { client } = fakeClient();
    const added = reminders.addReminder(client, {
      guildId: "1102334455667788990",
      channelId: "1102334455667789001",
      creatorId: "2102334455667788001",
      text: "Third reminder",
      intervalMinutes: 30,
      fromTime: "09:00",
      toTime: "18:00",
    });
    expect(added.id).toBe(5);
    expect(db().prepare("SELECT value FROM meta WHERE key = 'reminders_next_id'").get()).toEqual({
      value: "6",
    });

    // Deleting keeps nextId at 6
    expect(reminders.deleteReminder(5)).toBe(true);
    expect(reminders.deleteReminder(999)).toBe(false);
    expect(exportLegacy("reminders.json")).toEqual({ nextId: 6, reminders: before.reminders });
  });

  it("imports scout-notifications.json into scout_notifications and exports equal", async () => {
    placeFixture("scout-notifications.json");
    const { runMigrations, exportLegacy } = await load();
    const scouts = await import("../../services/scout-scheduler");
    const { db } = await import("../index");
    const before = fixture("scout-notifications.json");

    const result = runMigrations();

    expect(result.imported).toEqual([{ file: "scout-notifications.json", table: "scout_notifications", rows: 3 }]);
    expect(exportLegacy("scout-notifications.json")).toEqual(before);
    expect(existsSync(dataFile("scout-notifications.json"))).toBe(false);

    expect(
      db().prepare("SELECT id, message_id, going_user_id FROM scout_notifications ORDER BY rowid").all()
    ).toEqual([
      {
        id: "1400000000000000001:2102334455667788002",
        message_id: "1400000000000000001",
        going_user_id: "2102334455667788002",
      },
      {
        id: "1400000000000000001:2102334455667788003",
        message_id: "1400000000000000001",
        going_user_id: "2102334455667788003",
      },
      {
        id: "1400000000000000002:2202334455667788002",
        message_id: "1400000000000000002",
        going_user_id: "2202334455667788002",
      },
    ]);

    // Canceling by messageId removes both rows for that message and keeps the other message
    scouts.cancelScoutNotifications("1400000000000000001");
    expect(exportLegacy("scout-notifications.json")).toEqual([before[2]]);
  });

  it("imports every data/maps/*.population-history.json, leaves map cache files alone, and round-trips export", async () => {
    placeFixture("maps/ts31_x3_europe.population-history.json");
    placeFixture("maps/finals.population-history.json");
    // Map cache files that must stay on disk untouched
    writeFileSync(dataFile("maps/ts31_x3_europe.db"), "sqlite-cache");
    writeFileSync(dataFile("maps/ts31_x3_europe.meta.json"), '{"lastUpdated":1}');
    writeFileSync(dataFile("maps/status.json"), '{"finals":{"status":"ok"}}');
    mkdirSync(dataFile("maps/ts31_x3_europe"), { recursive: true });
    writeFileSync(dataFile("maps/ts31_x3_europe/map-2026-11-30.sql"), "INSERT ...");

    const ts31Before = fixture("maps/ts31_x3_europe.population-history.json");
    const finalsBefore = fixture("maps/finals.population-history.json");

    let mod = await load();
    const pop = await import("../../services/population-history");
    const result = mod.runMigrations();

    expect(result.imported).toEqual([
      { file: "maps/finals.population-history.json", table: "population_history", rows: 1 },
      { file: "maps/ts31_x3_europe.population-history.json", table: "population_history", rows: 1 },
    ]);
    expect(existsSync(dataFile("maps/ts31_x3_europe.population-history.json"))).toBe(false);
    expect(existsSync(dataFile("maps/finals.population-history.json"))).toBe(false);
    // Backup copies exist
    expect(JSON.parse(readFileSync(join(result.backupDir!, "maps/finals.population-history.json"), "utf-8"))).toEqual(
      finalsBefore
    );
    expect(
      JSON.parse(readFileSync(join(result.backupDir!, "maps/ts31_x3_europe.population-history.json"), "utf-8"))
    ).toEqual(ts31Before);
    // Map cache files stayed untouched
    expect(readFileSync(dataFile("maps/ts31_x3_europe.db"), "utf-8")).toBe("sqlite-cache");
    expect(readFileSync(dataFile("maps/ts31_x3_europe.meta.json"), "utf-8")).toBe('{"lastUpdated":1}');
    expect(readFileSync(dataFile("maps/status.json"), "utf-8")).toBe('{"finals":{"status":"ok"}}');
    expect(readFileSync(dataFile("maps/ts31_x3_europe/map-2026-11-30.sql"), "utf-8")).toBe("INSERT ...");

    // Reads work from SQLite
    expect(pop.getPlayerHistory("ts31.x3.europe", 101)).toEqual([
      { date: "2026-11-30", population: 12450, villageCount: 14 },
      { date: "2026-11-29", population: 12100, villageCount: 14 },
    ]);
    expect(pop.getPlayerHistoryByName("finals", "champion")).toEqual([
      { date: "2026-11-30", population: 35000, villageCount: 30 },
    ]);

    // Export writes back both files deep-equal, and re-import restores them cleanly
    const { exportJson } = await import("../export-json");
    const written = exportJson();
    expect(written).toEqual(
      expect.arrayContaining([
        "maps/finals.population-history.json",
        "maps/ts31_x3_europe.population-history.json",
      ])
    );
    expect(JSON.parse(readFileSync(dataFile("maps/finals.population-history.json"), "utf-8"))).toEqual(finalsBefore);
    expect(JSON.parse(readFileSync(dataFile("maps/ts31_x3_europe.population-history.json"), "utf-8"))).toEqual(
      ts31Before
    );

    mod = await restart();
    const reimport = mod.runMigrations(undefined, new Date("2026-12-01T10:00:00.000Z"));
    expect(reimport.imported).toHaveLength(written.length);
    const popAfter = await import("../../services/population-history");
    expect(popAfter.getPlayerHistory("ts31.x3.europe", 101)).toHaveLength(2);
    expect(popAfter.getPlayerHistoryByName("finals", "Champion")).toHaveLength(1);
  });
});

describe("corrupt and malformed JSON aborts import", () => {
  it.each([
    ["stats.json", '{"g1": {'],
    ["push-stats.json", '{"g1": ['],
    ["reminders.json", '{"nextId": 1, "reminders": ['],
    ["scout-notifications.json", '[{"messageId":'],
    ["maps/ts31_x3_europe.population-history.json", '{"serverKey": "ts31.x3.europe",'],
  ])("aborts on corrupt %s and leaves every file in place with DB untouched", async (badFile, raw) => {
    placeFixture("stats.json");
    const target = dataFile(badFile);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, raw);
    const { runMigrations, exportLegacy } = await load();

    expect(() => runMigrations()).toThrow(/every file is still in data.*is not valid JSON/);

    expect(existsSync(dataFile("stats.json"))).toBe(true);
    expect(readFileSync(target, "utf-8")).toBe(raw);
    expect(exportLegacy("stats.json")).toEqual({});
  });

  it("refuses malformed structures for reminders, scout notifications and population history", async () => {
    writeFileSync(dataFile("reminders.json"), JSON.stringify({ reminders: [] }));
    let mod = await load();
    expect(() => mod.runMigrations()).toThrow(/nextId must be a number/);
    expect(existsSync(dataFile("reminders.json"))).toBe(true);

    mod = await restart();
    writeFileSync(dataFile("reminders.json"), JSON.stringify({ nextId: 1, reminders: [] }));
    writeFileSync(dataFile("scout-notifications.json"), "{}");
    expect(() => mod.runMigrations()).toThrow(/must hold a JSON array/);
    expect(existsSync(dataFile("scout-notifications.json"))).toBe(true);

    mod = await restart();
    writeFileSync(dataFile("scout-notifications.json"), "[]");
    mkdirSync(dataFile("maps"), { recursive: true });
    writeFileSync(dataFile("maps/bad.population-history.json"), JSON.stringify({ serverKey: "", snapshots: [] }));
    expect(() => mod.runMigrations()).toThrow(/serverKey must be a non-empty string/);
    expect(existsSync(dataFile("maps/bad.population-history.json"))).toBe(true);
  });

  it("refuses duplicate serverKey across two population-history files", async () => {
    mkdirSync(dataFile("maps"), { recursive: true });
    const doc = { serverKey: "finals", snapshots: [] };
    writeFileSync(dataFile("maps/a.population-history.json"), JSON.stringify(doc));
    writeFileSync(dataFile("maps/b.population-history.json"), JSON.stringify(doc));
    const { runMigrations } = await load();

    expect(() => runMigrations()).toThrow(/duplicate serverKey "finals"/);
    expect(existsSync(dataFile("maps/a.population-history.json"))).toBe(true);
    expect(existsSync(dataFile("maps/b.population-history.json"))).toBe(true);
  });
});

describe("change bus events per store", () => {
  it("emits the right table and key on writes for every aux store", async () => {
    const { onChange } = await import("../changes");
    const stats = await import("../../services/stats");
    const pushStats = await import("../../services/push-stats");
    const reminders = await import("../../services/reminder-scheduler");
    const scouts = await import("../../services/scout-scheduler");
    const pop = await import("../../services/population-history");

    const seen: string[] = [];
    const stop = onChange((c) => seen.push(`${c.table}:${c.key}`));

    stats.recordContribution({ guildId: "g1", confedId: "c1" }, "u1", 1, 2, 100);
    pushStats.recordPushContribution({ guildId: "g1" }, "Alpha", 1, 2, 50000);

    const { client } = fakeClient();
    const rem = reminders.addReminder(client, {
      guildId: "g1",
      channelId: "ch1",
      creatorId: "u1",
      text: "ping",
      intervalMinutes: 60,
      fromTime: "00:00",
      toTime: "23:59",
    });
    reminders.deleteReminder(rem.id);

    scouts.scheduleScoutNotification(
      client,
      {
        messageId: "m1",
        channelId: "ch1",
        guildId: "g1",
        requesterId: "u1",
        goingUserId: "u2",
        goingUserName: "Scout",
        coords: { x: 1, y: 2 },
        arrivalTimestamp: Math.floor(Date.now() / 1000) + 3600,
      },
      vi.fn().mockResolvedValue(undefined)
    );
    scouts.cancelScoutNotifications("m1");

    pop.captureSnapshot("ts31.x3.europe", [
      {
        targetMapId: 1,
        x: 1,
        y: 2,
        tribe: 1,
        villageId: 10,
        villageName: "Cap",
        playerId: 7,
        playerName: "Alpha",
        allianceId: 1,
        allianceName: "DRAMA",
        population: 500,
      },
    ]);

    stop();

    expect(seen).toEqual([
      "defense_stats:g1:c1",
      "push_stats:g1",
      `reminders:${rem.id}`,
      `reminders:${rem.id}`,
      "scout_notifications:m1:u2",
      "scout_notifications:m1:u2",
      "population_history:ts31.x3.europe",
    ]);
  });
});

describe("scheduler boot from SQLite", () => {
  it("loadAndRescheduleReminders fires reminders from SQLite, updates lastFiredAt, and respects delete", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T10:15:00.000Z"));

    await seedLegacyJson("reminders.json", {
      nextId: 3,
      reminders: [
        {
          id: 1,
          guildId: "g1",
          channelId: "ch1",
          creatorId: "u1",
          text: "Reminder one",
          intervalMinutes: 30,
          fromTime: "10:00",
          toTime: "18:00",
          createdAt: Date.now() - 60_000,
        },
        {
          id: 2,
          guildId: "g1",
          channelId: "ch1",
          creatorId: "u1",
          text: "Reminder two (to cancel)",
          intervalMinutes: 30,
          fromTime: "10:00",
          toTime: "18:00",
          createdAt: Date.now() - 60_000,
        },
      ],
    });

    // Simulate process restart so only SQLite holds state
    await restart();
    const reminders = await import("../../services/reminder-scheduler");
    const { client, send } = fakeClient();

    reminders.loadAndRescheduleReminders(client);
    expect(reminders.deleteReminder(2)).toBe(true);

    // At 10:15 with 30m interval starting 10:00, next fire is 10:30 (15m away)
    await vi.advanceTimersByTimeAsync(15 * 60 * 1000 + 100);

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ content: "Reminder one" });
    const stored = reminders.getRemindersForGuild("g1");
    expect(stored).toHaveLength(1);
    expect(stored[0].id).toBe(1);
    expect(stored[0].lastFiredAt).toBeDefined();

    // Clean up scheduled timeout
    reminders.deleteReminder(1);
  });

  it("loadAndRescheduleNotifications fires expired entries immediately and reschedules future ones from SQLite", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T12:00:00.000Z"));
    const nowSec = Math.floor(Date.now() / 1000);

    await seedLegacyJson("scout-notifications.json", [
      {
        messageId: "m-expired",
        channelId: "ch-scout",
        guildId: "g1",
        requesterId: "u-req",
        goingUserId: "u-past",
        goingUserName: "EarlyScout",
        coords: { x: 1, y: 2 },
        arrivalTimestamp: nowSec - 60,
      },
      {
        messageId: "m-future",
        channelId: "ch-scout",
        guildId: "g1",
        requesterId: "u-req",
        goingUserId: "u-future",
        goingUserName: "LaterScout",
        coords: { x: 3, y: 4 },
        arrivalTimestamp: nowSec + 600,
      },
      {
        messageId: "m-cancel",
        channelId: "ch-scout",
        guildId: "g1",
        requesterId: "u-req",
        goingUserId: "u-cancel",
        goingUserName: "CancelScout",
        coords: { x: 5, y: 6 },
        arrivalTimestamp: nowSec + 900,
      },
    ]);

    // Simulate process restart so only SQLite holds state
    const mod = await restart();
    const scouts = await import("../../services/scout-scheduler");
    const { client, send } = fakeClient();
    const markAsDone = vi.fn().mockResolvedValue(undefined);

    scouts.loadAndRescheduleNotifications(client, markAsDone);
    await vi.advanceTimersByTimeAsync(10);

    // Expired notification fired and was removed from SQLite
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].content).toContain("EarlyScout");
    expect(markAsDone).toHaveBeenCalledWith("m-expired", "ch-scout", client);
    expect((mod.exportLegacy("scout-notifications.json") as { messageId: string }[]).map((n) => n.messageId)).toEqual([
      "m-future",
      "m-cancel",
    ]);

    // Cancel m-cancel before it fires
    scouts.cancelScoutNotifications("m-cancel");
    expect((mod.exportLegacy("scout-notifications.json") as { messageId: string }[]).map((n) => n.messageId)).toEqual([
      "m-future",
    ]);

    // Advance past both 600s and 900s: only m-future fires
    await vi.advanceTimersByTimeAsync(1000 * 1000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0].content).toContain("LaterScout");
    expect(markAsDone).toHaveBeenCalledWith("m-future", "ch-scout", client);
    expect(mod.exportLegacy("scout-notifications.json")).toEqual([]);
  });
});
