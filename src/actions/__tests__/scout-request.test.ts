import { mkdtempSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ActionContext } from "../types";

vi.mock("../../services/map-data", () => ({
  ensureMapData: vi.fn().mockResolvedValue(true),
  getVillageAt: vi.fn().mockResolvedValue(null),
  formatVillageDisplay: vi.fn(),
}));
vi.mock("../../services/scout-message", () => ({
  postScoutCard: vi.fn(),
  updateScoutCard: vi.fn().mockResolvedValue(true),
}));
vi.mock("../../services/scout-scheduler", () => ({
  scheduleScoutNotification: vi.fn(),
  cancelScoutNotifications: vi.fn(),
}));
vi.mock("../../services/action-history", () => ({ recordAction: vi.fn().mockReturnValue(1) }));

const originalCwd = process.cwd();
const context = {
  guildId: "guild",
  scope: { guildId: "guild" },
  userId: "user",
  roleIds: ["guild"],
  isAdministrator: false,
  memberPermissions: 0n,
  surface: "discord",
  client: {},
  config: { serverKey: "ts33.x3.international", scoutChannelId: "scouts" },
} as unknown as ActionContext;
const input = { coords: "0|0", note: "WWK?" };

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "drama-scout-create-"));
  mkdirSync(join(dir, "data"));
  process.chdir(dir);
  vi.resetModules();
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  const { closeDb } = await import("../../db");
  closeDb();
  process.chdir(originalCwd);
  vi.restoreAllMocks();
});

it("removes the stored request when posting the card throws or returns false, and records no history", async () => {
  const store = await import("../../services/scout-requests");
  const messages = await import("../../services/scout-message");
  const history = await import("../../services/action-history");
  const { executeScoutRequestAction } = await import("../scout.action");

  vi.mocked(messages.postScoutCard)
    .mockRejectedValueOnce(new Error("Missing Permissions"))
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);

  const thrown = await executeScoutRequestAction(context, input);
  expect(thrown).toMatchObject({
    success: false,
    error: expect.stringContaining("**Could not post to the scouting channel.**"),
  });
  expect(store.getOpenScoutRequests(context.scope)).toHaveLength(0);
  expect(store.getScoutRequest(context.scope, 1)).toBeUndefined();
  expect(history.recordAction).not.toHaveBeenCalled();

  const gone = await executeScoutRequestAction(context, input);
  expect(gone).toMatchObject({
    success: false,
    error: expect.stringContaining("no longer exists"),
  });
  expect(store.getOpenScoutRequests(context.scope)).toHaveLength(0);
  expect(store.getScoutRequest(context.scope, 2)).toBeUndefined();
  expect(history.recordAction).not.toHaveBeenCalled();

  const ok = await executeScoutRequestAction(context, input);
  expect(ok).toMatchObject({ success: true, scoutId: 3 });
  expect(store.getOpenScoutRequests(context.scope).map((r) => r.id)).toEqual([3]);
  expect(history.recordAction).toHaveBeenCalledTimes(1);
});

it("keeps another scout request created while posting the card is pending", async () => {
  const store = await import("../../services/scout-requests");
  const messages = await import("../../services/scout-message");
  const { executeScoutRequestAction } = await import("../scout.action");

  vi.mocked(messages.postScoutCard).mockImplementationOnce(async () => {
    store.addScoutRequest(context.scope, {
      channelId: "scouts",
      x: 1,
      y: 2,
      note: "other",
      requesterId: "other-user",
    });
    throw new Error("Missing Access");
  });

  const result = await executeScoutRequestAction(context, input);
  expect(result.success).toBe(false);
  expect(store.getOpenScoutRequests(context.scope).map((r) => r.id)).toEqual([2]);
  expect(store.getScoutRequest(context.scope, 2)?.note).toBe("other");
});
