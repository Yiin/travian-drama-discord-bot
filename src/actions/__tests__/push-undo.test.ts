import { mkdtempSync, mkdirSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ActionContext } from "../types";

vi.mock("../../services/map-data", () => ({
  getVillageAt: vi.fn().mockResolvedValue(null),
  formatVillageDisplay: vi.fn(),
}));
vi.mock("../../services/push-message", () => ({
  updatePushCard: vi.fn(),
  postContributionMessage: vi.fn(),
  archivePushThread: vi.fn(),
  unarchivePushThread: vi.fn(),
}));
vi.mock("../../services/player-accounts", () => ({
  getAccountForUser: () => "Alice",
}));

const originalCwd = process.cwd();
let tempDir: string;

const adminContext = {
  guildId: "guild",
  scope: { guildId: "guild" },
  userId: "admin",
  client: {},
  roleIds: [],
  isAdministrator: true,
  config: { serverKey: "ts33.x3.international" },
} as unknown as ActionContext;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "drama-push-undo-"));
  mkdirSync(join(tempDir, "data"));
  process.chdir(tempDir);
  vi.resetModules();
  vi.clearAllMocks();
});

afterEach(async () => {
  const { closeDb } = await import("../../db");
  closeDb();
  process.chdir(originalCwd);
  rmSync(tempDir, { recursive: true, force: true });
});

async function setup() {
  const pushRequests = await import("../../services/push-requests");
  const pushStats = await import("../../services/push-stats");
  const { executePushEditContributionAction } = await import("../push-edit-contribution.action");
  const { executePushTransferAction } = await import("../push-transfer.action");
  const { executeUndoAction } = await import("../undo.action");

  const added = pushRequests.addPushRequest(adminContext.scope, 10, 20, 100_000, "req", "Req");
  if ("error" in added) throw new Error(added.error);
  const { requestId } = added;

  pushRequests.reportResourcesSent(adminContext.scope, requestId, "Alice", 50_000);
  pushStats.recordPushContribution(adminContext.scope, "Alice", 10, 20, 50_000);

  return {
    pushRequests,
    pushStats,
    executePushEditContributionAction,
    executePushTransferAction,
    executeUndoAction,
    requestId,
  };
}

it("restores push stats when undoing a push contribution edit", async () => {
  const { pushRequests, pushStats, executePushEditContributionAction, executeUndoAction, requestId } = await setup();

  const startingAlice = pushStats.getPlayerPushStats(adminContext.scope, "Alice");
  const startingLeaderboard = pushStats.getPushLeaderboard(adminContext.scope);
  const startingVillage = pushStats.getVillagePushStats(adminContext.scope, 10, 20);

  const edit = await executePushEditContributionAction(adminContext, {
    requestId,
    accountName: "Alice",
    newAmount: 20_000,
  });
  expect(edit.success).toBe(true);
  if (!edit.success) throw new Error(edit.error);
  expect(pushStats.getPlayerPushStats(adminContext.scope, "Alice")?.totalResources).toBe(20_000);

  const undo = await executeUndoAction(adminContext, { actionId: edit.actionId });
  expect(undo.success).toBe(true);

  expect(pushRequests.getPushRequestById(adminContext.scope, requestId)?.resourcesSent).toBe(50_000);
  expect(pushStats.getPlayerPushStats(adminContext.scope, "Alice")).toEqual(startingAlice);
  expect(pushStats.getPushLeaderboard(adminContext.scope)).toEqual(startingLeaderboard);
  expect(pushStats.getVillagePushStats(adminContext.scope, 10, 20)).toEqual(startingVillage);
});

it("restores push stats when undoing a push contribution transfer", async () => {
  const { pushRequests, pushStats, executePushTransferAction, executeUndoAction, requestId } = await setup();

  const startingAlice = pushStats.getPlayerPushStats(adminContext.scope, "Alice");
  const startingBob = pushStats.getPlayerPushStats(adminContext.scope, "Bob");
  const startingLeaderboard = pushStats.getPushLeaderboard(adminContext.scope);
  const startingVillage = pushStats.getVillagePushStats(adminContext.scope, 10, 20);

  const transfer = await executePushTransferAction(adminContext, {
    requestId,
    fromAccount: "Alice",
    toAccount: "Bob",
  });
  expect(transfer.success).toBe(true);
  if (!transfer.success) throw new Error(transfer.error);
  expect(pushStats.getPlayerPushStats(adminContext.scope, "Alice")).toBeNull();
  expect(pushStats.getPlayerPushStats(adminContext.scope, "Bob")?.totalResources).toBe(50_000);

  const undo = await executeUndoAction(adminContext, { actionId: transfer.actionId });
  expect(undo.success).toBe(true);

  expect(pushRequests.getPushRequestById(adminContext.scope, requestId)?.contributors).toEqual([
    { accountName: "Alice", resources: 50_000 },
  ]);
  expect(pushStats.getPlayerPushStats(adminContext.scope, "Alice")).toEqual(startingAlice);
  expect(pushStats.getPlayerPushStats(adminContext.scope, "Bob")).toEqual(startingBob);
  expect(pushStats.getPushLeaderboard(adminContext.scope)).toEqual(startingLeaderboard);
  expect(pushStats.getVillagePushStats(adminContext.scope, 10, 20)).toEqual(startingVillage);
});
