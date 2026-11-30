import { mkdtempSync, mkdirSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PermissionFlagsBits } from "discord.js";
import { closeDb, db } from "../../db";
import { onChange, type Change } from "../../db/changes";
import { setAccount } from "../../services/player-accounts";
import { addRequest as addStackRequest, getRequestById as getStackRequest } from "../../services/defense-requests";
import { addRequest as addDefCall, reportTroopsSent as reportDefCallSent } from "../../services/def-calls";
import { addPushRequest, reportResourcesSent } from "../../services/push-requests";
import { recordContribution } from "../../services/stats";
import { recordPushContribution } from "../../services/push-stats";
import { addScoutRequest, getScoutRequest, setScoutMessageId } from "../../services/scout-requests";
import { scheduleScoutNotification } from "../../services/scout-scheduler";
import { executeStackAction } from "../stack.action";
import { executeSentAction } from "../sent.action";
import { executeUpdateDefAction } from "../updatedef.action";
import { executeDeleteDefAction } from "../deletedef.action";
import { executeMoveAction } from "../move.action";
import { executeUndoAction } from "../undo.action";
import { executeDefCallSentAction } from "../def-call-sent.action";
import { executeDefCallEditAction } from "../def-call-edit.action";
import { executeDefCallCloseAction } from "../def-call-close.action";
import { executePushSentAction } from "../push-sent.action";
import { executePushEditAction } from "../push-edit.action";
import { executePushCloseAction } from "../push-close.action";
import { executePushEditContributionAction } from "../push-edit-contribution.action";
import { executePushTransferAction } from "../push-transfer.action";
import { executeAccountRenameAction } from "../account.action";
import { executeStatsAdjustAction } from "../stats-adjust.action";
import { completeScout, executeScoutRequestAction } from "../scout.action";
import type { ActionContext } from "../types";

vi.mock("../../services/map-data", () => ({
  ensureMapData: vi.fn().mockResolvedValue(true),
  getVillageAt: vi.fn().mockResolvedValue(null),
  formatVillageDisplay: vi.fn(),
  getMapLink: () => "https://example.test",
}));
vi.mock("../../services/defense-message", () => ({
  updateGlobalMessage: vi.fn().mockResolvedValue(null),
}));
vi.mock("../../services/def-calls-message", () => ({
  updateDefCallCard: vi.fn().mockResolvedValue(undefined),
  refreshHubChannel: vi.fn().mockResolvedValue(undefined),
  archiveDefCallThread: vi.fn().mockResolvedValue(undefined),
  unarchiveDefCallThread: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../services/push-message", () => ({
  updatePushCard: vi.fn().mockResolvedValue(undefined),
  markPushComplete: vi.fn().mockResolvedValue(undefined),
  postContributionMessage: vi.fn().mockResolvedValue(undefined),
  archivePushThread: vi.fn().mockResolvedValue(undefined),
  unarchivePushThread: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../services/scout-message", () => ({
  postScoutCard: vi.fn().mockResolvedValue(true),
  updateScoutCard: vi.fn().mockResolvedValue(true),
}));
vi.mock("../../services/landing-scheduler", () => ({
  scheduleLanding: vi.fn(),
  cancelLanding: vi.fn(),
}));

const TABLES = [
  "stack_queue",
  "def_calls",
  "push_requests",
  "scout_requests",
  "action_history",
  "defense_stats",
  "push_stats",
  "player_accounts",
  "scout_notifications",
] as const;

const GUILD = "g1";
const SCOPE = { guildId: GUILD };

function makeContext(overrides: Partial<ActionContext> = {}): ActionContext {
  return {
    guildId: GUILD,
    scope: SCOPE,
    userId: "u1",
    roleIds: [],
    isAdministrator: true,
    memberPermissions: PermissionFlagsBits.Administrator,
    surface: "discord",
    client: {} as ActionContext["client"],
    config: {
      serverKey: "ts1.x1.europe",
      defenseChannelId: "ch-def",
      defCallsChannelId: "ch-calls",
      pushChannelId: "ch-push",
      scoutChannelId: "ch-scout",
    },
    ...overrides,
  };
}

function snapshotDb(): Record<string, { key: string; data: string }[]> {
  const database = db();
  const out: Record<string, { key: string; data: string }[]> = {};
  for (const table of TABLES) {
    const keyCol = table === "player_accounts" ? "guild_id" : table === "scout_notifications" ? "id" : "scope_key";
    out[table] = database
      .prepare(`SELECT ${keyCol} AS key, data FROM ${table} ORDER BY ${keyCol}`)
      .all() as { key: string; data: string }[];
  }
  return out;
}

/** Make the next write to `table` abort with a SQLite error. */
function failWritesTo(table: string, op: "INSERT" | "DELETE" = "INSERT"): void {
  db().exec(`
    CREATE TEMP TRIGGER fail_${table}_${op.toLowerCase()}
    BEFORE ${op} ON ${table}
    BEGIN
      SELECT RAISE(ABORT, 'injected failure on ${table}');
    END;
  `);
}

const originalCwd = process.cwd();
let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "drama-tx-"));
  mkdirSync(join(tempDir, "data"));
  process.chdir(tempDir);
  closeDb();
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  closeDb();
  process.chdir(originalCwd);
  rmSync(tempDir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

async function expectAtomicRollback(run: () => Promise<unknown> | unknown): Promise<void> {
  const before = snapshotDb();
  const emitted: Change[] = [];
  const off = onChange((change) => emitted.push(change));
  try {
    await expect(Promise.resolve().then(run)).rejects.toThrow("injected failure");
  } finally {
    off();
  }
  expect(snapshotDb()).toEqual(before);
  expect(emitted).toEqual([]);
}

describe("atomic multi-store action writes", () => {
  it("executeStackAction rolls back stack_queue when action_history write throws", async () => {
    failWritesTo("action_history");
    await expectAtomicRollback(() =>
      executeStackAction(makeContext(), { coords: "10|20", troopsNeeded: 5000, message: "wall" })
    );
  });

  it("executeSentAction rolls back stack_queue and defense_stats when action_history write throws", async () => {
    const added = addStackRequest(SCOPE, 10, 20, 5000, "", "u1");
    if ("error" in added) throw new Error(added.error);

    failWritesTo("action_history");
    await expectAtomicRollback(() =>
      executeSentAction(makeContext(), { target: String(added.requestId), troops: 1500, creditUserId: "u1" })
    );
  });

  it("executeUpdateDefAction rolls back stack_queue when action_history write throws", async () => {
    const added = addStackRequest(SCOPE, 10, 20, 5000, "old", "u1");
    if ("error" in added) throw new Error(added.error);

    failWritesTo("action_history");
    await expectAtomicRollback(() =>
      executeUpdateDefAction(makeContext(), { requestId: added.requestId, troopsNeeded: 9000, message: "new" })
    );
  });

  it("executeDeleteDefAction rolls back stack_queue when action_history write throws", async () => {
    const added = addStackRequest(SCOPE, 10, 20, 5000, "", "u1");
    if ("error" in added) throw new Error(added.error);

    failWritesTo("action_history");
    await expectAtomicRollback(() =>
      executeDeleteDefAction(makeContext(), { requestId: added.requestId })
    );
  });

  it("executeMoveAction rolls back stack_queue when action_history write throws", async () => {
    const first = addStackRequest(SCOPE, 1, 1, 1000, "", "u1");
    const second = addStackRequest(SCOPE, 2, 2, 2000, "", "u1");
    if ("error" in first || "error" in second) throw new Error("setup failed");

    failWritesTo("action_history");
    await expectAtomicRollback(() =>
      executeMoveAction(makeContext(), { requestId: second.requestId, toPosition: 1 })
    );
  });

  it("executeUndoAction rolls back stack_queue and action_history when defense_stats write throws", async () => {
    const added = addStackRequest(SCOPE, 10, 20, 5000, "", "u1");
    if ("error" in added) throw new Error(added.error);
    const sent = await executeSentAction(makeContext(), {
      target: String(added.requestId),
      troops: 1500,
      creditUserId: "u1",
    });
    if (!sent.success) throw new Error(sent.error);

    failWritesTo("defense_stats");
    await expectAtomicRollback(() =>
      executeUndoAction(makeContext(), { actionId: sent.actionId })
    );
    expect(getStackRequest(SCOPE, added.requestId)?.troopsSent).toBe(1500);
  });

  it("executeUndoAction rolls back push_requests and action_history when push_stats write throws", async () => {
    setAccount(GUILD, "u1", "Alice");
    const added = addPushRequest(SCOPE, 5, 6, 100_000, "u1", "Alice");
    if ("error" in added) throw new Error(added.error);
    const sent = await executePushSentAction(makeContext(), {
      target: String(added.requestId),
      resources: 25_000,
    });
    if (!sent.success) throw new Error(sent.error);

    failWritesTo("push_stats");
    await expectAtomicRollback(() =>
      executeUndoAction(makeContext(), { actionId: sent.actionId })
    );
  });

  it("executeDefCallSentAction rolls back def_calls and defense_stats when action_history write throws", async () => {
    setAccount(GUILD, "u1", "Alice");
    const { requestId } = addDefCall(SCOPE, 3, 4, 2_000_000_000, "u1", "Alice", undefined, 10_000);

    failWritesTo("action_history");
    await expectAtomicRollback(() =>
      executeDefCallSentAction(makeContext(), { requestId, troops: 2000 })
    );
  });

  it("executeDefCallEditAction rolls back def_calls and defense_stats when action_history write throws", async () => {
    setAccount(GUILD, "u1", "Alice");
    const { requestId } = addDefCall(SCOPE, 3, 4, 2_000_000_000, "u1", "Alice", undefined, 10_000);
    reportDefCallSent(SCOPE, requestId, "Alice", 3000);
    recordContribution(SCOPE, "u1", 3, 4, 3000);

    failWritesTo("action_history");
    await expectAtomicRollback(() =>
      executeDefCallEditAction(makeContext(), { requestId, troops: 1000 })
    );
  });

  it("executeDefCallCloseAction rolls back def_calls when action_history write throws", async () => {
    const { requestId } = addDefCall(SCOPE, 3, 4, 2_000_000_000, "u1", "Alice", undefined, 10_000);

    failWritesTo("action_history");
    await expectAtomicRollback(() =>
      executeDefCallCloseAction(makeContext(), { requestId }, {})
    );
  });

  it("executePushSentAction rolls back push_requests and push_stats when action_history write throws", async () => {
    setAccount(GUILD, "u1", "Alice");
    const added = addPushRequest(SCOPE, 5, 6, 100_000, "u1", "Alice");
    if ("error" in added) throw new Error(added.error);

    failWritesTo("action_history");
    await expectAtomicRollback(() =>
      executePushSentAction(makeContext(), { target: String(added.requestId), resources: 40_000 })
    );
  });

  it("executePushEditAction rolls back push_requests when action_history write throws", async () => {
    const added = addPushRequest(SCOPE, 5, 6, 100_000, "u1", "Alice");
    if ("error" in added) throw new Error(added.error);

    failWritesTo("action_history");
    await expectAtomicRollback(() =>
      executePushEditAction(makeContext(), { requestId: added.requestId, resourcesNeeded: 200_000 })
    );
  });

  it("executePushCloseAction rolls back push_requests when action_history write throws", async () => {
    const added = addPushRequest(SCOPE, 5, 6, 100_000, "u1", "Alice");
    if ("error" in added) throw new Error(added.error);

    failWritesTo("action_history");
    await expectAtomicRollback(() =>
      executePushCloseAction(makeContext(), { requestId: added.requestId }, {})
    );
  });

  it("executePushEditContributionAction rolls back push_requests and push_stats when action_history write throws", async () => {
    const added = addPushRequest(SCOPE, 5, 6, 100_000, "u1", "Alice");
    if ("error" in added) throw new Error(added.error);
    reportResourcesSent(SCOPE, added.requestId, "Alice", 50_000);
    recordPushContribution(SCOPE, "Alice", 5, 6, 50_000);

    failWritesTo("action_history");
    await expectAtomicRollback(() =>
      executePushEditContributionAction(makeContext(), {
        requestId: added.requestId,
        accountName: "Alice",
        newAmount: 20_000,
      })
    );
  });

  it("executePushTransferAction rolls back push_requests and push_stats when action_history write throws", async () => {
    const added = addPushRequest(SCOPE, 5, 6, 100_000, "u1", "Alice");
    if ("error" in added) throw new Error(added.error);
    reportResourcesSent(SCOPE, added.requestId, "Alice", 50_000);
    recordPushContribution(SCOPE, "Alice", 5, 6, 50_000);

    failWritesTo("action_history");
    await expectAtomicRollback(() =>
      executePushTransferAction(makeContext(), {
        requestId: added.requestId,
        fromAccount: "Alice",
        toAccount: "Bob",
      })
    );
  });

  it("executeAccountRenameAction rolls back player_accounts and push_requests when push_stats write throws", async () => {
    setAccount(GUILD, "u1", "Alice");
    const added = addPushRequest(SCOPE, 5, 6, 100_000, "u1", "Alice");
    if ("error" in added) throw new Error(added.error);
    reportResourcesSent(SCOPE, added.requestId, "Alice", 50_000);
    recordPushContribution(SCOPE, "Alice", 5, 6, 50_000);

    failWritesTo("push_stats");
    await expectAtomicRollback(() =>
      executeAccountRenameAction(makeContext(), { oldName: "Alice", newName: "Alicia" })
    );
  });

  it("executeStatsAdjustAction rolls back defense_stats when action_history write throws", async () => {
    failWritesTo("action_history");
    await expectAtomicRollback(() =>
      executeStatsAdjustAction(makeContext(), { coords: "1|2", troops: 2500 })
    );
  });

  it("executeScoutRequestAction rolls back pruneScoutRequests when action_history write throws", async () => {
    const old = addScoutRequest(SCOPE, {
      channelId: "ch-scout",
      x: 1,
      y: 1,
      note: "",
      requesterId: "u1",
    });
    // Backdate and complete so pruneScoutRequests would remove it
    const row = db().prepare("SELECT data FROM scout_requests WHERE scope_key = ?").get(GUILD) as { data: string };
    const doc = JSON.parse(row.data);
    doc.requests[0].status = "done";
    doc.requests[0].completedAt = 1;
    db().prepare("UPDATE scout_requests SET data = ? WHERE scope_key = ?").run(JSON.stringify(doc), GUILD);

    failWritesTo("action_history");
    await expect(
      executeScoutRequestAction(makeContext(), { coords: "3|4", note: "check" })
    ).rejects.toThrow("injected failure");
    // The old completed request was NOT pruned because the prune+recordAction tx rolled back
    expect(getScoutRequest(SCOPE, old.id)).toBeDefined();
  });

  it("completeScout rolls back scout_requests when scout_notifications delete throws", async () => {
    const created = addScoutRequest(SCOPE, {
      channelId: "ch-scout",
      x: 3,
      y: 4,
      note: "",
      requesterId: "u1",
    });
    setScoutMessageId(SCOPE, created.id, "msg-1");
    scheduleScoutNotification(
      {} as ActionContext["client"],
      {
        messageId: "msg-1",
        channelId: "ch-scout",
        guildId: GUILD,
        requesterId: "u1",
        goingUserId: "u2",
        goingUserName: "Bob",
        coords: { x: 3, y: 4 },
        arrivalTimestamp: Math.floor(Date.now() / 1000) - 10,
      },
      async () => {}
    );

    failWritesTo("scout_notifications", "DELETE");
    await expectAtomicRollback(() =>
      completeScout({} as ActionContext["client"], SCOPE, created.id, "https://ts1.x1.europe.travian.com/report?id=1")
    );
  });
});
