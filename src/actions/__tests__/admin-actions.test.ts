import { beforeEach, describe, expect, it, vi } from "vitest";
import { PermissionFlagsBits } from "discord.js";
import { configAdmins, makeContext, notConfigAdmins, SCOPE } from "./gate-helpers";
import { checkCommandDefault, checkConfigAdmin } from "../permissions";

vi.mock("../../db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../db")>()),
  transaction: <T>(fn: () => T) => fn(),
}));
vi.mock("../../services/stats", () => ({ resetStats: vi.fn(), recordContribution: vi.fn() }));
vi.mock("../../services/worlds", () => ({
  currentWorld: () => ({ id: "ts1.x1.europe@2026-03-01", serverKey: "ts1.x1.europe", startedAt: Date.UTC(2026, 2, 1) }),
  worldLabel: () => "ts1.x1.europe, started Mar 2026",
}));
vi.mock("../../services/action-history", () => ({ recordAction: vi.fn().mockReturnValue(7) }));
vi.mock("../../services/push-stats", () => ({
  editGlobalStats: vi.fn().mockReturnValue({ success: true, previousAmount: 1000 }),
  transferGlobalStats: vi.fn().mockReturnValue({ success: true, transferredAmount: 5000 }),
}));
vi.mock("../../services/defense-message", () => ({ updateGlobalMessage: vi.fn() }));
vi.mock("../validation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../validation")>()),
  validateDefenseConfig: (scope: { guildId: string }) =>
    scope.guildId === "g1"
      ? { valid: true, guildId: "g1", scope, config: {} }
      : { valid: false, error: "⚠️ **This server is not set up yet.**" },
}));

import { resetStats, recordContribution } from "../../services/stats";
import { editGlobalStats, transferGlobalStats } from "../../services/push-stats";
import { updateGlobalMessage } from "../../services/defense-message";
import { executeStatsResetAction } from "../stats-reset.action";
import { executeStatsAdjustAction } from "../stats-adjust.action";
import { executePushStatsEditAction, executePushStatsTransferAction } from "../push-stats.action";
import { executeStackPanelRefreshAction } from "../stack-panel.action";

beforeEach(() => vi.clearAllMocks());

describe("checkConfigAdmin", () => {
  for (const [name, overrides] of Object.entries(configAdmins)) {
    it(`allows ${name}`, () => expect(checkConfigAdmin(makeContext(overrides))).toBeNull());
  }
  for (const [name, overrides] of Object.entries(notConfigAdmins)) {
    it(`refuses ${name}`, () =>
      expect(checkConfigAdmin(makeContext(overrides))).toBe("⚠️ **Only administrators can do this.**"));
  }
});

describe("checkCommandDefault", () => {
  it("never refuses a Discord call: Discord applied it already", () => {
    expect(checkCommandDefault(makeContext(), "setup")).toBeNull();
  });
  it("needs Manage Guild or Administrator on the web", () => {
    const web = { surface: "web" as const };
    expect(checkCommandDefault(makeContext(web), "setup")).not.toBeNull();
    expect(checkCommandDefault(makeContext({ ...web, memberPermissions: PermissionFlagsBits.ManageChannels }), "reminder")).not.toBeNull();
    expect(checkCommandDefault(makeContext({ ...web, memberPermissions: PermissionFlagsBits.ManageGuild }), "setup")).toBeNull();
    expect(checkCommandDefault(makeContext({ ...web, memberPermissions: PermissionFlagsBits.Administrator }), "reminder")).toBeNull();
    expect(checkCommandDefault(makeContext({ ...web, ...configAdmins["bot owner"] }), "setup")).toBeNull();
  });
});

const adminCases = [
  ["executeStatsResetAction", (c: ReturnType<typeof makeContext>) => executeStatsResetAction(c), resetStats],
  [
    "executeStatsAdjustAction",
    (c: ReturnType<typeof makeContext>) => executeStatsAdjustAction(c, { coords: "1|2", troops: 100 }),
    recordContribution,
  ],
  [
    "executePushStatsEditAction",
    (c: ReturnType<typeof makeContext>) => executePushStatsEditAction(c, { playerName: "John", amount: 2000 }),
    editGlobalStats,
  ],
  [
    "executePushStatsTransferAction",
    (c: ReturnType<typeof makeContext>) => executePushStatsTransferAction(c, { from: "A", to: "B" }),
    transferGlobalStats,
  ],
] as const;

describe.each(adminCases)("%s", (_name, run, mutator) => {
  for (const [name, overrides] of Object.entries(notConfigAdmins)) {
    it(`refuses ${name} and changes nothing`, async () => {
      const result = await run(makeContext(overrides));
      expect(result).toEqual({ success: false, error: "⚠️ **Only administrators can do this.**" });
      expect(mutator).not.toHaveBeenCalled();
    });
  }
  for (const [name, overrides] of Object.entries(configAdmins)) {
    it(`runs for ${name}`, async () => {
      expect((await run(makeContext(overrides))).success).toBe(true);
      expect(mutator).toHaveBeenCalledTimes(1);
    });
  }
});

describe("texts", () => {
  const admin = makeContext(configAdmins.Administrator);
  it("keeps the old confirmations", async () => {
    expect(executeStatsResetAction(admin)).toEqual({
      success: true,
      confirmText: "✅ Defense stats for ts1.x1.europe, started Mar 2026 reset. Past worlds keep theirs.",
    });
    expect(resetStats).toHaveBeenCalledWith(SCOPE);
    expect(executePushStatsEditAction(admin, { playerName: "John", amount: 2000 })).toMatchObject({
      confirmText: "✅ Changed **John** global stats: **1k** → **2k**.",
    });
    expect(executePushStatsTransferAction(admin, { from: "A", to: "B" })).toMatchObject({
      confirmText: "✅ Transferred **A** stats to **B** (**5k**).",
    });
  });
  it("passes store errors through", () => {
    vi.mocked(transferGlobalStats).mockReturnValueOnce({ success: false, error: "Cannot transfer to the same player." });
    expect(executePushStatsTransferAction(admin, { from: "A", to: "A" })).toEqual({
      success: false,
      error: "Cannot transfer to the same player.",
    });
  });
});

describe("executeStackPanelRefreshAction", () => {
  it("re-posts the panel for any member", async () => {
    const context = makeContext();
    expect(await executeStackPanelRefreshAction(context)).toEqual({ success: true, confirmText: "✅ Queue panel re-posted." });
    expect(updateGlobalMessage).toHaveBeenCalledWith(context.client, SCOPE);
  });
  it("refuses a scope that is not set up", async () => {
    const result = await executeStackPanelRefreshAction(makeContext({ scope: { guildId: "g-unset" } }));
    expect(result.success).toBe(false);
    expect(updateGlobalMessage).not.toHaveBeenCalled();
  });
});
