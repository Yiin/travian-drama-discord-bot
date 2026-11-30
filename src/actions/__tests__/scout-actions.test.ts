import { beforeEach, describe, expect, it, vi } from "vitest";
import { configAdmins, GUILD, makeContext, MANAGER_ROLE, SCOPE } from "./gate-helpers";
import type { ScoutRequest } from "../../services/scout-requests";

vi.mock("../../db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../db")>()),
  transaction: <T>(fn: () => T) => fn(),
}));
vi.mock("../../services/map-data", () => ({
  ensureMapData: vi.fn().mockResolvedValue(true),
  getVillageAt: vi.fn().mockResolvedValue(null),
  formatVillageDisplay: vi.fn(),
}));
vi.mock("../../services/scout-message", () => ({
  postScoutCard: vi.fn().mockResolvedValue(true),
  updateScoutCard: vi.fn().mockResolvedValue(true),
}));
vi.mock("../../services/scout-scheduler", () => ({
  scheduleScoutNotification: vi.fn(),
  cancelScoutNotifications: vi.fn(),
}));
vi.mock("../../services/action-history", () => ({ recordAction: vi.fn().mockReturnValue(9) }));
vi.mock("../../services/scout-requests", () => {
  const requests: ScoutRequest[] = [];
  return {
    requests,
    formatScoutId: (id: number) => `S${id}`,
    addScoutRequest: vi.fn((_scope, input) => {
      const request = { ...input, id: requests.length + 1, status: "open", going: [], createdAt: 0 } as ScoutRequest;
      requests.push(request);
      return request;
    }),
    pruneScoutRequests: vi.fn(),
    getScoutRequest: (_scope: unknown, id: number) => requests.find((r) => r.id === id),
    findScoutByMessageId: vi.fn(),
    setScoutGoing: vi.fn((_scope, id, going) => {
      const request = requests.find((r) => r.id === id);
      request?.going.push(going);
      return request;
    }),
    markScoutDone: vi.fn((_scope, id, reportUrl) => {
      const request = requests.find((r) => r.id === id);
      if (request) Object.assign(request, { status: "done", reportUrl, messageId: request.messageId ?? "m1" });
      return request;
    }),
    removeScoutRequest: vi.fn((_scope, id) => {
      const index = requests.findIndex((r) => r.id === id);
      if (index === -1) return undefined;
      return requests.splice(index, 1)[0];
    }),
  };
});

import * as store from "../../services/scout-requests";
import { postScoutCard, updateScoutCard } from "../../services/scout-message";
import { cancelScoutNotifications, scheduleScoutNotification } from "../../services/scout-scheduler";
import { recordAction } from "../../services/action-history";
import { executeScoutGoingAction, executeScoutRequestAction, executeScoutResultAction } from "../scout.action";

const requests = (store as unknown as { requests: ScoutRequest[] }).requests;
const config = { serverKey: "ts1.x1.europe", scoutChannelId: "scouts", scoutRoleId: "r-scout" };
const restrictedConfig = { ...config, permissions: { request: ["r-caller"], manage: [MANAGER_ROLE] } };
const REPORT = "https://ts1.x1.europe.travian.com/report?id=1";

beforeEach(() => {
  requests.length = 0;
  vi.clearAllMocks();
});

describe("executeScoutRequestAction", () => {
  it("stores the request, posts the card and records it for undo", async () => {
    const result = await executeScoutRequestAction(makeContext({ config }), { coords: "3|4", note: "WWK?" });
    expect(result).toMatchObject({
      success: true,
      actionId: 9,
      scoutId: 1,
      confirmText: "✅ Scout request #S1 posted for (3|4) Unknown/new village.",
    });
    expect(store.addScoutRequest).toHaveBeenCalledWith(SCOPE, expect.objectContaining({
      channelId: "scouts", x: 3, y: 4, note: "WWK?", requesterId: "u1", scoutRoleId: "r-scout",
    }));
    expect(postScoutCard).toHaveBeenCalledTimes(1);
    expect(recordAction).toHaveBeenCalledWith(SCOPE, expect.objectContaining({ type: "SCOUT_REQUEST_ADD", requestId: 1 }));
  });

  it("refuses a member without the request role and allows the role, a manager-free admin and the owner", async () => {
    const denied = await executeScoutRequestAction(makeContext({ config: restrictedConfig }), { coords: "3|4", note: "x" });
    expect(denied).toMatchObject({ success: false, error: expect.stringContaining("**You can't create requests.**") });
    expect(store.addScoutRequest).not.toHaveBeenCalled();

    const withRole = makeContext({ config: restrictedConfig, roleIds: [GUILD, "r-caller"] });
    expect((await executeScoutRequestAction(withRole, { coords: "3|4", note: "x" })).success).toBe(true);
    const admin = makeContext({ config: restrictedConfig, ...configAdmins.Administrator });
    expect((await executeScoutRequestAction(admin, { coords: "3|4", note: "x" })).success).toBe(true);
  });

  it("names the missing scout channel and a gone channel, removing the stored request", async () => {
    const noChannel = await executeScoutRequestAction(makeContext({ config: { serverKey: "k" } }), { coords: "1|1", note: "x" });
    expect(noChannel).toMatchObject({ success: false, error: expect.stringContaining("**No scouting channel yet.**") });
    vi.mocked(postScoutCard).mockResolvedValueOnce(false);
    const gone = await executeScoutRequestAction(makeContext({ config }), { coords: "1|1", note: "x" });
    expect(gone).toMatchObject({ success: false, error: expect.stringContaining("no longer exists") });
    expect(store.removeScoutRequest).toHaveBeenCalledWith(SCOPE, 1);
    expect(requests).toHaveLength(0);
    expect(recordAction).not.toHaveBeenCalled();
  });

  it("removes the stored request and returns an error when posting the card throws", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(postScoutCard).mockRejectedValueOnce(new Error("Missing Permissions"));
    const result = await executeScoutRequestAction(makeContext({ config }), { coords: "1|1", note: "x" });
    errSpy.mockRestore();

    expect(result).toMatchObject({
      success: false,
      error: expect.stringContaining("**Could not post to the scouting channel.**"),
    });
    expect(store.removeScoutRequest).toHaveBeenCalledWith(SCOPE, 1);
    expect(requests).toHaveLength(0);
    expect(recordAction).not.toHaveBeenCalled();
  });
});

describe("executeScoutGoingAction and executeScoutResultAction", () => {
  beforeEach(async () => {
    await executeScoutRequestAction(makeContext({ config }), { coords: "3|4", note: "x" });
    requests[0].messageId = "m1";
    vi.clearAllMocks();
  });

  it("lets any member mark going and schedules the landing reminder", async () => {
    const context = makeContext({ config: restrictedConfig, userId: "u7" });
    const result = await executeScoutGoingAction(context, { scoutId: 1, time: " 12:30 ", displayName: "Seven" });
    expect(result).toMatchObject({ success: true, confirmText: expect.stringMatching(/^✅ Marked you as going, lands <t:\d+:R>\.$/) });
    expect(store.setScoutGoing).toHaveBeenCalledWith(SCOPE, 1, expect.objectContaining({ userId: "u7", rawTime: "12:30" }));
    expect(updateScoutCard).toHaveBeenCalledTimes(1);
    expect(scheduleScoutNotification).toHaveBeenCalledWith(
      context.client,
      expect.objectContaining({ messageId: "m1", goingUserId: "u7" }),
      expect.any(Function)
    );
  });

  it("keeps a time it cannot read without a reminder", async () => {
    const result = await executeScoutGoingAction(makeContext(), { scoutId: 1, time: "soon", displayName: "U" });
    expect(result).toMatchObject({ confirmText: '✅ Marked you as going, at "soon" (could not read that as a time, so no reminder).' });
    expect(scheduleScoutNotification).not.toHaveBeenCalled();
  });

  it("lets any member post a result, then refuses a second one", async () => {
    const context = makeContext({ config: restrictedConfig, userId: "u7" });
    const result = await executeScoutResultAction(context, { scoutId: 1, link: REPORT });
    expect(result).toEqual({ success: true, scoutId: 1, confirmText: "✅ Result saved for #S1. The card now links to the report." });
    expect(store.markScoutDone).toHaveBeenCalledWith(SCOPE, 1, REPORT);
    expect(cancelScoutNotifications).toHaveBeenCalledWith("m1");

    const again = await executeScoutResultAction(context, { scoutId: 1, link: REPORT });
    expect(again).toEqual({ success: false, error: "⚠️ **This scout request is already done.**" });
    expect(await executeScoutGoingAction(context, { scoutId: 1, time: "1:00", displayName: "U" })).toMatchObject({ success: false });
  });

  it("refuses a link that is not a report and an unknown id", async () => {
    const bad = await executeScoutResultAction(makeContext({ config }), { scoutId: 1, link: "https://example.com/x" });
    expect(bad).toMatchObject({ success: false, error: expect.stringContaining("**That is not a Travian report link.**") });
    expect(store.markScoutDone).not.toHaveBeenCalled();
    const missing = await executeScoutResultAction(makeContext({ config }), { scoutId: 99, link: REPORT });
    expect(missing).toEqual({ success: false, error: "⚠️ **Scout request not found.**" });
  });
});
