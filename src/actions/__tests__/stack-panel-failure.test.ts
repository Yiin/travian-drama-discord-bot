import { mkdtempSync, mkdirSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb } from "../../db";
import {
  addRequest,
  getRequestById,
  getRequestPosition,
} from "../../services/defense-requests";
import { getAction } from "../../services/action-history";
import { getUserStats } from "../../services/stats";
import { updateGlobalMessage } from "../../services/defense-message";
import { executeStackAction } from "../stack.action";
import { executeSentAction } from "../sent.action";
import { executeUpdateDefAction } from "../updatedef.action";
import { executeDeleteDefAction } from "../deletedef.action";
import { executeMoveAction } from "../move.action";
import { executeUndoAction } from "../undo.action";
import type { ActionContext } from "../types";

vi.mock("../../services/map-data", () => ({
  ensureMapData: vi.fn().mockResolvedValue(true),
  getVillageAt: vi.fn().mockResolvedValue(null),
  formatVillageDisplay: vi.fn(),
  getMapLink: () => "https://example.test",
}));
vi.mock("../../services/defense-message", () => ({
  updateGlobalMessage: vi.fn(),
}));

const GUILD = "g1";
const SCOPE = { guildId: GUILD };

function makeContext(): ActionContext {
  return {
    guildId: GUILD,
    scope: SCOPE,
    userId: "u1",
    roleIds: [],
    isAdministrator: true,
    memberPermissions: 0n,
    surface: "discord",
    client: {} as ActionContext["client"],
    config: {
      serverKey: "ts1.x1.europe",
      defenseChannelId: "ch-def",
    },
  };
}

const originalCwd = process.cwd();
let tempDir: string;
let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "drama-panel-fail-"));
  mkdirSync(join(tempDir, "data"));
  process.chdir(tempDir);
  closeDb();
  vi.clearAllMocks();
  vi.mocked(updateGlobalMessage).mockRejectedValue(new Error("Missing Permissions"));
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  closeDb();
  process.chdir(originalCwd);
  rmSync(tempDir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("stack panel refresh failures do not fail saved actions", () => {
  it("executeStackAction returns success and keeps the new request when updateGlobalMessage rejects", async () => {
    const result = await executeStackAction(makeContext(), {
      coords: "10|20",
      troopsNeeded: 5000,
      message: "urgent",
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(getRequestById(SCOPE, result.requestId)).toMatchObject({
      x: 10,
      y: 20,
      troopsNeeded: 5000,
      message: "urgent",
    });
    expect(getAction(SCOPE, result.actionId)).toBeDefined();
    expect(errorSpy).toHaveBeenCalledWith("[Stack] stack panel:", expect.any(Error));
  });

  it("executeSentAction returns success and keeps the troops and stats when updateGlobalMessage rejects", async () => {
    const added = addRequest(SCOPE, 10, 20, 5000, "", "u1");
    if ("error" in added) throw new Error(added.error);

    const result = await executeSentAction(makeContext(), {
      target: String(added.requestId),
      troops: 1200,
      creditUserId: "u1",
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(getRequestById(SCOPE, added.requestId)?.troopsSent).toBe(1200);
    expect(getUserStats(SCOPE, "u1")?.totalTroops).toBe(1200);
    expect(getAction(SCOPE, result.actionId)).toBeDefined();
    expect(errorSpy).toHaveBeenCalledWith("[Sent] stack panel:", expect.any(Error));
  });

  it("executeUpdateDefAction returns success and keeps the edit when updateGlobalMessage rejects", async () => {
    const added = addRequest(SCOPE, 10, 20, 5000, "old", "u1");
    if ("error" in added) throw new Error(added.error);

    const result = await executeUpdateDefAction(makeContext(), {
      requestId: added.requestId,
      troopsNeeded: 8000,
      message: "new",
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(getRequestById(SCOPE, added.requestId)).toMatchObject({
      troopsNeeded: 8000,
      message: "new",
    });
    expect(getAction(SCOPE, result.actionId)).toBeDefined();
    expect(errorSpy).toHaveBeenCalledWith("[UpdateDef] stack panel:", expect.any(Error));
  });

  it("executeDeleteDefAction returns success and keeps the deletion when updateGlobalMessage rejects", async () => {
    const added = addRequest(SCOPE, 10, 20, 5000, "", "u1");
    if ("error" in added) throw new Error(added.error);

    const result = await executeDeleteDefAction(makeContext(), {
      requestId: added.requestId,
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(getRequestById(SCOPE, added.requestId)).toBeUndefined();
    expect(getAction(SCOPE, result.actionId)).toBeDefined();
    expect(errorSpy).toHaveBeenCalledWith("[DeleteDef] stack panel:", expect.any(Error));
  });

  it("executeMoveAction returns success and keeps the new position when updateGlobalMessage rejects", async () => {
    const first = addRequest(SCOPE, 1, 1, 1000, "", "u1");
    const second = addRequest(SCOPE, 2, 2, 2000, "", "u1");
    if ("error" in first || "error" in second) throw new Error("setup failed");

    const result = await executeMoveAction(makeContext(), {
      requestId: second.requestId,
      toPosition: 1,
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(getRequestPosition(SCOPE, second.requestId)).toBe(1);
    expect(getAction(SCOPE, result.actionId)).toBeDefined();
    expect(errorSpy).toHaveBeenCalledWith("[Move] stack panel:", expect.any(Error));
  });

  it("executeUndoAction returns success and keeps the undo when updateGlobalMessage rejects", async () => {
    const created = await executeStackAction(makeContext(), {
      coords: "10|20",
      troopsNeeded: 5000,
      message: "",
    });
    if (!created.success) throw new Error(created.error);
    errorSpy.mockClear();

    const result = await executeUndoAction(makeContext(), {
      actionId: created.actionId,
    });

    expect(result.success).toBe(true);
    expect(getRequestById(SCOPE, created.requestId)).toBeUndefined();
    expect(getAction(SCOPE, created.actionId)?.undone).toBe(true);
    expect(errorSpy).toHaveBeenCalledWith("[Undo] stack panel:", expect.any(Error));
  });
});
