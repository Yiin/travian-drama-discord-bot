import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Change } from "../changes";
import type { LegacyStore } from "../legacy-json";

const FIXTURES = join(__dirname, "fixtures");
const originalCwd = process.cwd();
let dir: string;

const MAIN = { guildId: "1102334455667788990" };
const CONFED = { guildId: "1102334455667788990", confedId: "c1" };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "drama-req-stores-"));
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

async function loadDb() {
  const migrate = await import("../migrate");
  const legacy = await import("../legacy-json");
  const exportLegacy = (file: string) => legacy.LEGACY_STORES.find((s) => s.file === file)!.exportLegacy();
  return { ...migrate, ...legacy, exportLegacy };
}

async function restart() {
  const { closeDb } = await import("../index");
  closeDb();
  vi.resetModules();
  return loadDb();
}

describe("request store legacy import round trips", () => {
  it("imports defense-requests.json into stack_queue with deep-equal export", async () => {
    placeFixture("defense-requests.json");
    const { runMigrations, exportLegacy } = await loadDb();
    const stack = await import("../../services/defense-requests");
    const before = fixture("defense-requests.json");

    const result = runMigrations();

    expect(result.imported).toEqual([{ file: "defense-requests.json", table: "stack_queue", rows: 3 }]);
    expect(exportLegacy("defense-requests.json")).toEqual(before);
    expect(existsSync(dataFile("defense-requests.json"))).toBe(false);
    expect(stack.getGlobalMessageId(MAIN)).toBe("1402334455667789001");
    expect(stack.getRequestById(MAIN, 2)?.message).toBe('Capital cropper "priority" — Ünïcödé');
    expect(stack.getRequestById(CONFED, 1)?.x).toBe(5);
  });

  it("imports def-calls.json into def_calls with deep-equal export", async () => {
    placeFixture("def-calls.json");
    const { runMigrations, exportLegacy } = await loadDb();
    const defCalls = await import("../../services/def-calls");
    const before = fixture("def-calls.json");

    const result = runMigrations();

    expect(result.imported).toEqual([{ file: "def-calls.json", table: "def_calls", rows: 2 }]);
    expect(exportLegacy("def-calls.json")).toEqual(before);
    expect(existsSync(dataFile("def-calls.json"))).toBe(false);
    expect(defCalls.getHubButtonMessageId(MAIN)).toBe("1402334455667789100");
    expect(defCalls.getRequestById(MAIN, 3)?.landed).toBe(true);
    expect(defCalls.getAllDefCallScopes()).toEqual([MAIN, CONFED]);
  });

  it("imports push-requests.json into push_requests with deep-equal export", async () => {
    placeFixture("push-requests.json");
    const { runMigrations, exportLegacy } = await loadDb();
    const push = await import("../../services/push-requests");
    const before = fixture("push-requests.json");

    const result = runMigrations();

    expect(result.imported).toEqual([{ file: "push-requests.json", table: "push_requests", rows: 2 }]);
    expect(exportLegacy("push-requests.json")).toEqual(before);
    expect(existsSync(dataFile("push-requests.json"))).toBe(false);
    expect(push.getPushRequestByChannelId(MAIN, "1702334455667789001")?.requestId).toBe(1);
    expect(push.getPushRequestById(MAIN, 2)?.closed).toBe(true);
    expect(push.getPushRequestById(CONFED, 1)?.resourcesNeeded).toBe(1000000);
  });

  it("imports scout-requests.json into scout_requests with deep-equal export", async () => {
    placeFixture("scout-requests.json");
    const { runMigrations, exportLegacy } = await loadDb();
    const scouts = await import("../../services/scout-requests");
    const before = fixture("scout-requests.json");

    const result = runMigrations();

    expect(result.imported).toEqual([{ file: "scout-requests.json", table: "scout_requests", rows: 2 }]);
    expect(exportLegacy("scout-requests.json")).toEqual(before);
    expect(existsSync(dataFile("scout-requests.json"))).toBe(false);
    expect(scouts.getOpenScoutRequests(MAIN).map((r) => r.id)).toEqual([1]);
    expect(scouts.findScoutByMessageId("1902334455667789010")).toMatchObject({
      scope: CONFED,
      request: { id: 1, note: "Artefact scout" },
    });
  });

  it("imports action-history.json into action_history with deep-equal export", async () => {
    placeFixture("action-history.json");
    const { runMigrations, exportLegacy } = await loadDb();
    const history = await import("../../services/action-history");
    const before = fixture("action-history.json");

    const result = runMigrations();

    expect(result.imported).toEqual([{ file: "action-history.json", table: "action_history", rows: 2 }]);
    expect(exportLegacy("action-history.json")).toEqual(before);
    expect(existsSync(dataFile("action-history.json"))).toBe(false);
    expect(history.getAction(MAIN, 2)?.previousState?.troopsNeeded).toBe(12000);
    expect(history.getLatestUndoableActionId(MAIN, "2102334455667788001")).toBe(3);
    expect(history.getLatestUndoableActionId(CONFED, "2102334455667788005")).toBe(1);
  });

  it("round-trips all five request stores through exportJson and re-import with no loss", async () => {
    const files = [
      "defense-requests.json",
      "def-calls.json",
      "push-requests.json",
      "scout-requests.json",
      "action-history.json",
    ];
    for (const file of files) placeFixture(file);
    let mod = await loadDb();
    expect(mod.runMigrations().imported).toHaveLength(files.length);

    const { exportJson } = await import("../export-json");
    exportJson();
    mod = await restart();
    mod.runMigrations(undefined, new Date("2026-12-01T12:00:00.000Z"));

    for (const file of files) {
      expect(mod.exportLegacy(file)).toEqual(fixture(file));
    }
  });
});

describe("legacy id migration and history expiry coupling", () => {
  it("fills missing stack createdAt and ids, expires only the affected scope's history, and rolls back on later error", async () => {
    writeFileSync(
      dataFile("defense-requests.json"),
      JSON.stringify({
        [MAIN.guildId]: {
          requests: [{ x: 1, y: 2, troopsSent: 0, troopsNeeded: 500, message: "", requesterId: "u1", contributors: [] }],
          recentlyCompleted: [],
        },
      })
    );
    placeFixture("action-history.json");

    const { runMigrations, LEGACY_STORES, exportLegacy } = await loadDb();
    const broken: LegacyStore = {
      file: "broken.json",
      table: "broken",
      readLegacy: () => ({ x: 1 }),
      importLegacy: () => {},
      exportLegacy: () => ({}),
    };
    writeFileSync(dataFile("broken.json"), "{}");

    // Failed import rolls back both stack_queue and the action_history expiry
    expect(() => runMigrations([...LEGACY_STORES, broken])).toThrow(/broken\.json did not read back equal/);
    expect(exportLegacy("action-history.json")).toEqual({});
    expect(existsSync(dataFile("defense-requests.json"))).toBe(true);
    expect(existsSync(dataFile("action-history.json"))).toBe(true);

    // Real import succeeds: assigns id + createdAt and expires MAIN history without touching CONFED
    const result = runMigrations(LEGACY_STORES, new Date("2026-12-01T13:00:00.000Z"));
    expect(result.imported.map((i) => i.file)).toEqual(["action-history.json", "defense-requests.json"]);

    const stack = await import("../../services/defense-requests");
    const migrated = stack.getGuildDefenseData(MAIN);
    expect(migrated.nextId).toBe(2);
    expect(migrated.requests[0].id).toBe(1);
    expect(typeof migrated.requests[0].createdAt).toBe("number");

    const history = await import("../../services/action-history");
    expect(history.getAction(MAIN, 1)).toMatchObject({ undone: true, expiredReason: "expired by id migration" });
    expect(history.getAction(MAIN, 2)?.expiredReason).toBeUndefined();
    expect(history.getAction(MAIN, 3)).toMatchObject({ undone: true, expiredReason: "expired by id migration" });
    expect(history.getAction(CONFED, 1)?.undone).toBe(false);
  });

  it("aborts cleanly when a request store entry has no requests array", async () => {
    writeFileSync(dataFile("def-calls.json"), JSON.stringify({ g1: { nextId: 1 } }));
    const { runMigrations, exportLegacy } = await loadDb();

    expect(() => runMigrations()).toThrow(/every file is still in data.*requests array/);
    expect(existsSync(dataFile("def-calls.json"))).toBe(true);
    expect(exportLegacy("def-calls.json")).toEqual({});
  });
});

describe("change bus emissions per store", () => {
  it("emits the table and scope key for writes across every request store and history", async () => {
    const { onChange } = await import("../changes");
    const stack = await import("../../services/defense-requests");
    const defCalls = await import("../../services/def-calls");
    const push = await import("../../services/push-requests");
    const scouts = await import("../../services/scout-requests");
    const history = await import("../../services/action-history");
    const { expireActionHistory } = await import("../../services/history-expiry");

    const seen: Change[] = [];
    const stop = onChange((change) => seen.push(change));

    stack.addRequest(MAIN, 1, 2, 1000, "hold", "u1");
    stack.addRequest(CONFED, 3, 4, 2000, "confed", "u2");
    defCalls.addRequest(MAIN, 5, 6, 1730010000, "u1", "Alpha");
    push.addPushRequest(CONFED, 7, 8, 500000, "u2", "WingOne");
    scouts.addScoutRequest(MAIN, { channelId: "c1", x: 9, y: 10, note: "check", requesterId: "u1" });
    const actionId = history.recordAction(MAIN, {
      type: "DEF_ADD",
      userId: "u1",
      coords: { x: 1, y: 2 },
      requestId: 1,
      data: { troopsNeeded: 1000 },
    });

    expect(seen).toEqual([
      { table: "stack_queue", key: MAIN.guildId },
      { table: "stack_queue", key: `${CONFED.guildId}:${CONFED.confedId}` },
      { table: "def_calls", key: MAIN.guildId },
      { table: "push_requests", key: `${CONFED.guildId}:${CONFED.confedId}` },
      { table: "scout_requests", key: MAIN.guildId },
      { table: "action_history", key: MAIN.guildId },
    ]);

    // history-expiry writes through the same action_history store
    seen.length = 0;
    expect(expireActionHistory(MAIN.guildId, "test expiry")).toBe(1);
    expect(seen).toEqual([{ table: "action_history", key: MAIN.guildId }]);
    // Second expiry has nothing left to change and emits nothing
    seen.length = 0;
    expect(expireActionHistory(MAIN.guildId, "test expiry")).toBe(0);
    expect(seen).toEqual([]);

    // undoAction runs in one transaction and emits both store changes after commit
    const undoId = history.recordAction(CONFED, {
      type: "DEF_ADD",
      userId: "u2",
      coords: { x: 3, y: 4 },
      requestId: 1,
      data: { troopsNeeded: 2000 },
    });
    seen.length = 0;
    expect(history.undoAction(CONFED, undoId).success).toBe(true);
    expect(seen).toEqual([
      { table: "stack_queue", key: `${CONFED.guildId}:${CONFED.confedId}` },
      { table: "action_history", key: `${CONFED.guildId}:${CONFED.confedId}` },
    ]);
    expect(history.getAction(MAIN, actionId)?.expiredReason).toBe("test expiry");

    stop();
  });
});
