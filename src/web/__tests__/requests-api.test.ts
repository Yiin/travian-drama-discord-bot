import { mkdtempSync, mkdirSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { BaseInteraction, PermissionFlagsBits, PermissionsBitField } from "discord.js";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// push-stats.ts fixes its file path at import, so point it at a temp dir before any import.
const { statsDir, originalCwd } = vi.hoisted(() => {
  const { mkdtempSync } = require("fs") as typeof import("fs");
  const cwd = process.cwd();
  const dir = mkdtempSync(require("path").join(require("os").tmpdir(), "drama-req-stats-"));
  process.chdir(dir);
  return { statsDir: dir, originalCwd: cwd };
});

// Map data and the Discord posts that must succeed for a create to stick.
// Every other Discord edit fails at once on the fake client and is logged, on both surfaces alike.
vi.mock("../../services/map-data", async (original) => ({
  ...(await original<typeof import("../../services/map-data")>()),
  ensureMapData: vi.fn(async () => true),
  getVillageAt: vi.fn(async (_key: string, x: number, y: number) => ({
    targetMapId: 1,
    x,
    y,
    tribe: 1,
    villageId: 1,
    playerId: 1,
    villageName: `V${x}`,
    playerName: "Target",
    allianceId: 1,
    allianceName: "ALLY",
    population: 500,
  })),
}));
vi.mock("../../services/def-calls-message", async (original) => ({
  ...(await original<typeof import("../../services/def-calls-message")>()),
  createDefCallThread: vi.fn(async () => ({ channelId: "500000000000000001", messageId: "500000000000000002" })),
}));
vi.mock("../../services/push-message", async (original) => ({
  ...(await original<typeof import("../../services/push-message")>()),
  createPushThread: vi.fn(async () => ({ channelId: "500000000000000003", messageId: "500000000000000004" })),
}));
vi.mock("../../services/scout-message", async (original) => ({
  ...(await original<typeof import("../../services/scout-message")>()),
  postScoutCard: vi.fn(async () => true),
  updateScoutCard: vi.fn(async () => true),
}));

import { buildActionContext } from "../../actions/context";
import { executeDefCallCloseAction } from "../../actions/def-call-close.action";
import { executeDefCallEditAction } from "../../actions/def-call-edit.action";
import { executeDefCallRequestAction } from "../../actions/def-call-request.action";
import { executeDefCallSentAction } from "../../actions/def-call-sent.action";
import { executeDeleteDefAction } from "../../actions/deletedef.action";
import { errors } from "../../actions/messages";
import { executeMoveAction } from "../../actions/move.action";
import { checkPermission, checkUndoPermission } from "../../actions/permissions";
import { executePushCloseAction } from "../../actions/push-close.action";
import { executePushDeleteAction } from "../../actions/push-delete.action";
import { executePushEditContributionAction } from "../../actions/push-edit-contribution.action";
import { executePushEditAction } from "../../actions/push-edit.action";
import { executePushRequestAction } from "../../actions/push-request.action";
import { executePushSentAction } from "../../actions/push-sent.action";
import { executePushStatsEditAction, executePushStatsTransferAction } from "../../actions/push-stats.action";
import { executePushTransferAction } from "../../actions/push-transfer.action";
import { executeScoutGoingAction, executeScoutRequestAction, executeScoutResultAction } from "../../actions/scout.action";
import { executeSentAction } from "../../actions/sent.action";
import { executeStackAction } from "../../actions/stack.action";
import type { ActionContext, ActionSuccess, PlainActionResult } from "../../actions/types";
import { executeUndoAction } from "../../actions/undo.action";
import { executeUpdateDefAction } from "../../actions/updatedef.action";
import { getScopeConfig } from "../../config/guild-config";
import { closeDb } from "../../db";
import * as defenseMessage from "../../services/defense-message";
import { getGuildHistory } from "../../services/action-history";
import { closeRequest, getGuildDefCalls, setLanded, updateChannelInfo } from "../../services/def-calls";
import { getGuildDefenseData } from "../../services/defense-requests";
import { setAccount } from "../../services/player-accounts";
import { getGuildPushData } from "../../services/push-requests";
import { getGuildPushStats } from "../../services/push-stats";
import { getAllScoutRequests } from "../../services/scout-requests";
import { createWebApp } from "../app";
import { createDevClient, createDevDirectory, DEV, seedDevData } from "../dev-fixtures";
import { SESSION_COOKIE } from "../session";

const ORIGIN = "http://localhost";
const MAIN = { guildId: DEV.guild };
const S = `/api/g/${DEV.guild}/main`;
const NOW = new Date("2026-11-30T12:00:00Z");

/** The dev directory's members, as an interaction would carry them. */
const MEMBERS = {
  plain: { userId: DEV.users.plain, username: "plain", roles: [] as string[], permissions: 0n },
  requester: { userId: DEV.users.requester, username: "requester", roles: [DEV.roles.request], permissions: 0n },
  manager: { userId: DEV.users.manager, username: "manager", roles: [DEV.roles.request, DEV.roles.manage], permissions: 0n },
  admin: { userId: DEV.users.admin, username: "admin", roles: [], permissions: PermissionFlagsBits.Administrator },
  manageChannels: {
    userId: DEV.users.manageChannels,
    username: "channels",
    roles: [],
    permissions: PermissionFlagsBits.ManageChannels,
  },
} as const;
type Who = keyof typeof MEMBERS;

/** The context the slash command builds for this member. */
function discordContext(who: Who): ActionContext {
  const m = MEMBERS[who];
  const interaction = {
    client: createDevClient(),
    user: { id: m.userId },
    member: { roles: m.roles },
    memberPermissions: new PermissionsBitField(m.permissions),
  } as unknown as BaseInteraction;
  return buildActionContext(interaction, MAIN, getScopeConfig(MAIN));
}

/** A new data dir with the seeded guild and one linked account per member. */
function freshWorld(): void {
  closeDb();
  rmSync(join(statsDir, "data", "push-stats.json"), { force: true });
  const dir = mkdtempSync(join(tmpdir(), "drama-req-api-"));
  mkdirSync(join(dir, "data"));
  process.chdir(dir);
  seedDevData();
  for (const m of Object.values(MEMBERS)) setAccount(DEV.guild, m.userId, `${m.username}Acc`);
}

function snapshot() {
  return {
    stack: getGuildDefenseData(MAIN),
    defCalls: getGuildDefCalls(MAIN),
    pushes: getGuildPushData(MAIN),
    pushStats: getGuildPushStats(MAIN),
    scouts: getAllScoutRequests(MAIN),
    history: getGuildHistory(MAIN),
  };
}

const app = createWebApp({
  client: createDevClient(),
  directory: createDevDirectory(),
  isReady: () => true,
  env: { NODE_ENV: "test", WEB_DEV_LOGIN: "1", WEB_STATIC_DIR: "/nonexistent" },
});

async function signIn(who: Who): Promise<string> {
  const res = await app.request("/auth/dev-login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: JSON.stringify({ userId: MEMBERS[who].userId }),
  });
  const pair = res.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .find((p) => p.startsWith(`${SESSION_COOKIE}=`));
  return pair!;
}

async function call(who: Who | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { Origin: ORIGIN, "Content-Type": "application/json" };
  if (who) headers.Cookie = await signIn(who);
  const res = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  // Tests read ad-hoc fields from many response shapes, so the body is loosely typed.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, json: (await res.json()) as any };
}

type Result = ActionSuccess | PlainActionResult;
type Setup = () => Promise<unknown>;

// Setup steps, run on the Discord surface in both worlds.
const stackBy = (who: Who, coords = "10|20") => () =>
  executeStackAction(discordContext(who), { coords, troopsNeeded: 1000, message: "anti cav" });
const defCallBy = (who: Who, coords = "30|40") => () =>
  executeDefCallRequestAction(discordContext(who), { coords, landing: "23:59:59", comment: "WW" });
const pushBy = (who: Who, coords = "50|60") => () =>
  executePushRequestAction(discordContext(who), { coords, resourcesNeeded: 100000 });
const pushSent = (who: Who, amount: number) => () =>
  executePushSentAction(discordContext(who), { target: "1", resources: amount });
const scoutBy = (who: Who) => () => executeScoutRequestAction(discordContext(who), { coords: "70|80", note: "fake?" });

interface Case {
  name: string;
  setup?: Setup[];
  who: Who;
  method: string;
  path: string;
  body?: unknown;
  direct: (ctx: ActionContext) => Promise<Result> | Result;
  /** Expected outcome; denied cases also name the error. */
  expect: "ok" | { error: (ctx: ActionContext) => string | null };
}

const denied = (permission: "request" | "manage", requesterId?: string) => ({
  error: (ctx: ActionContext) => checkPermission(ctx, permission, requesterId),
});

const CASES: Case[] = [
  // Stack queue
  {
    name: "stack create",
    who: "requester",
    method: "POST",
    path: `${S}/stack`,
    body: { coords: "10|20", troopsNeeded: 1000, note: "anti cav" },
    direct: (ctx) => executeStackAction(ctx, { coords: "10|20", troopsNeeded: 1000, message: "anti cav" }),
    expect: "ok",
  },
  {
    name: "stack create without the request role",
    who: "plain",
    method: "POST",
    path: `${S}/stack`,
    body: { coords: "10|20", troopsNeeded: 1000 },
    direct: (ctx) => executeStackAction(ctx, { coords: "10|20", troopsNeeded: 1000, message: "" }),
    expect: denied("request"),
  },
  {
    name: "stack sent, credited to another member",
    setup: [stackBy("requester")],
    who: "plain",
    method: "POST",
    path: `${S}/stack/1/sent`,
    body: { troops: "1,200", forUserId: DEV.users.manager },
    direct: (ctx) => executeSentAction(ctx, { target: "1", troops: 1200, creditUserId: DEV.users.manager }),
    expect: "ok",
  },
  {
    name: "stack edit by its requester",
    setup: [stackBy("requester")],
    who: "requester",
    method: "PATCH",
    path: `${S}/stack/1`,
    body: { troopsNeeded: 3000, note: "more" },
    direct: (ctx) => executeUpdateDefAction(ctx, { requestId: 1, troopsNeeded: 3000, message: "more" }),
    expect: "ok",
  },
  {
    name: "stack edit by a plain member",
    setup: [stackBy("requester")],
    who: "plain",
    method: "PATCH",
    path: `${S}/stack/1`,
    body: { troopsSent: 0 },
    direct: (ctx) => executeUpdateDefAction(ctx, { requestId: 1, troopsSent: 0 }),
    expect: denied("manage", DEV.users.requester),
  },
  {
    name: "stack remove by a manager",
    setup: [stackBy("requester")],
    who: "manager",
    method: "DELETE",
    path: `${S}/stack/1`,
    direct: (ctx) => executeDeleteDefAction(ctx, { requestId: 1 }),
    expect: "ok",
  },
  {
    name: "stack remove by a plain member",
    setup: [stackBy("requester")],
    who: "plain",
    method: "DELETE",
    path: `${S}/stack/1`,
    direct: (ctx) => executeDeleteDefAction(ctx, { requestId: 1 }),
    expect: denied("manage", DEV.users.requester),
  },
  {
    name: "stack move by a manager",
    setup: [stackBy("requester"), stackBy("requester", "11|21")],
    who: "manager",
    method: "POST",
    path: `${S}/stack/2/move`,
    body: { position: 1 },
    direct: (ctx) => executeMoveAction(ctx, { requestId: 2, toPosition: 1 }),
    expect: "ok",
  },
  {
    name: "stack move by its requester",
    setup: [stackBy("requester"), stackBy("requester", "11|21")],
    who: "requester",
    method: "POST",
    path: `${S}/stack/2/move`,
    body: { position: 1 },
    direct: (ctx) => executeMoveAction(ctx, { requestId: 2, toPosition: 1 }),
    expect: denied("manage"),
  },
  // Def calls
  {
    name: "def call create",
    who: "requester",
    method: "POST",
    path: `${S}/def-calls`,
    body: { coords: "30|40", landing: "23:59:59", note: "WW", limit: 5000 },
    direct: (ctx) => executeDefCallRequestAction(ctx, { coords: "30|40", landing: "23:59:59", comment: "WW", troopsNeeded: 5000 }),
    expect: "ok",
  },
  {
    name: "def call create without the request role",
    who: "plain",
    method: "POST",
    path: `${S}/def-calls`,
    body: { coords: "30|40", landing: "23:59:59" },
    direct: (ctx) => executeDefCallRequestAction(ctx, { coords: "30|40", landing: "23:59:59" }),
    expect: denied("request"),
  },
  {
    name: "def call sent",
    setup: [defCallBy("requester")],
    who: "plain",
    method: "POST",
    path: `${S}/def-calls/1/sent`,
    body: { troops: 300 },
    direct: (ctx) => executeDefCallSentAction(ctx, { requestId: 1, troops: 300 }),
    expect: "ok",
  },
  {
    name: "def call contribution of another member, by a manager",
    setup: [defCallBy("requester"), () => executeDefCallSentAction(discordContext("plain"), { requestId: 1, troops: 300 })],
    who: "manager",
    method: "PUT",
    path: `${S}/def-calls/1/contributions`,
    body: { troops: 0, forUserId: DEV.users.plain },
    direct: (ctx) => executeDefCallEditAction(ctx, { requestId: 1, troops: 0, creditUserId: DEV.users.plain }),
    expect: "ok",
  },
  {
    name: "def call contribution of another member, by a plain member",
    setup: [defCallBy("requester"), () => executeDefCallSentAction(discordContext("manager"), { requestId: 1, troops: 300 })],
    who: "plain",
    method: "PUT",
    path: `${S}/def-calls/1/contributions`,
    body: { troops: 10, forUserId: DEV.users.manager },
    direct: (ctx) => executeDefCallEditAction(ctx, { requestId: 1, troops: 10, creditUserId: DEV.users.manager }),
    expect: denied("manage"),
  },
  {
    name: "def call close by its requester",
    setup: [defCallBy("requester")],
    who: "requester",
    method: "POST",
    path: `${S}/def-calls/1/close`,
    direct: (ctx) => executeDefCallCloseAction(ctx, { requestId: 1 }, {}),
    expect: "ok",
  },
  {
    name: "def call close by a plain member",
    setup: [defCallBy("requester")],
    who: "plain",
    method: "POST",
    path: `${S}/def-calls/1/close`,
    direct: (ctx) => executeDefCallCloseAction(ctx, { requestId: 1 }, {}),
    expect: denied("manage", DEV.users.requester),
  },
  // Pushes
  {
    name: "push create",
    who: "requester",
    method: "POST",
    path: `${S}/pushes`,
    body: { coords: "50|60", amount: 100000 },
    direct: (ctx) => executePushRequestAction(ctx, { coords: "50|60", resourcesNeeded: 100000 }),
    expect: "ok",
  },
  {
    name: "push create without the request role",
    who: "plain",
    method: "POST",
    path: `${S}/pushes`,
    body: { coords: "50|60", amount: 100000 },
    direct: (ctx) => executePushRequestAction(ctx, { coords: "50|60", resourcesNeeded: 100000 }),
    expect: denied("request"),
  },
  {
    name: "push sent",
    setup: [pushBy("requester")],
    who: "plain",
    method: "POST",
    path: `${S}/pushes/1/sent`,
    body: { amount: 20000 },
    direct: (ctx) => executePushSentAction(ctx, { target: "1", resources: 20000 }),
    expect: "ok",
  },
  {
    name: "push edit by a plain member",
    setup: [pushBy("requester")],
    who: "plain",
    method: "PATCH",
    path: `${S}/pushes/1`,
    body: { amount: 5000 },
    direct: (ctx) => executePushEditAction(ctx, { requestId: 1, resourcesNeeded: 5000 }),
    expect: denied("manage", DEV.users.requester),
  },
  {
    name: "push edit by a manager",
    setup: [pushBy("requester")],
    who: "manager",
    method: "PATCH",
    path: `${S}/pushes/1`,
    body: { amount: 5000 },
    direct: (ctx) => executePushEditAction(ctx, { requestId: 1, resourcesNeeded: 5000 }),
    expect: "ok",
  },
  {
    name: "push close by its requester",
    setup: [pushBy("requester")],
    who: "requester",
    method: "POST",
    path: `${S}/pushes/1/close`,
    direct: (ctx) => executePushCloseAction(ctx, { requestId: 1 }, {}),
    expect: "ok",
  },
  {
    name: "push delete by a manager",
    setup: [pushBy("requester")],
    who: "manager",
    method: "DELETE",
    path: `${S}/pushes/1`,
    direct: (ctx) => executePushDeleteAction(ctx, { requestId: 1 }),
    expect: "ok",
  },
  {
    name: "push delete by its requester",
    setup: [pushBy("requester")],
    who: "requester",
    method: "DELETE",
    path: `${S}/pushes/1`,
    direct: (ctx) => executePushDeleteAction(ctx, { requestId: 1 }),
    expect: denied("manage"),
  },
  {
    name: "push contribution edit by a manager",
    setup: [pushBy("requester"), pushSent("plain", 20000)],
    who: "manager",
    method: "PUT",
    path: `${S}/pushes/1/contributions/plainAcc`,
    body: { amount: 15000 },
    direct: (ctx) => executePushEditContributionAction(ctx, { requestId: 1, accountName: "plainAcc", newAmount: 15000 }),
    expect: "ok",
  },
  {
    name: "push contribution edit of another account by a plain member",
    setup: [pushBy("requester"), pushSent("manager", 20000)],
    who: "plain",
    method: "PUT",
    path: `${S}/pushes/1/contributions/managerAcc`,
    body: { amount: 0 },
    direct: (ctx) => executePushEditContributionAction(ctx, { requestId: 1, accountName: "managerAcc", newAmount: 0 }),
    expect: { error: (ctx) => checkPermission(ctx, "manage") },
  },
  {
    name: "push contribution transfer by a manager",
    setup: [pushBy("requester"), pushSent("plain", 20000)],
    who: "manager",
    method: "POST",
    path: `${S}/pushes/1/transfer`,
    body: { from: "plainAcc", to: "adminAcc" },
    direct: (ctx) => executePushTransferAction(ctx, { requestId: 1, fromAccount: "plainAcc", toAccount: "adminAcc" }),
    expect: "ok",
  },
  {
    name: "push stats edit by Manage Channels",
    setup: [pushBy("requester"), pushSent("plain", 20000)],
    who: "manageChannels",
    method: "PUT",
    path: `${S}/push-stats/players/plainAcc`,
    body: { amount: 5 },
    direct: (ctx) => executePushStatsEditAction(ctx, { playerName: "plainAcc", amount: 5 }),
    expect: "ok",
  },
  {
    name: "push stats edit by a manage-role member",
    setup: [pushBy("requester"), pushSent("plain", 20000)],
    who: "manager",
    method: "PUT",
    path: `${S}/push-stats/players/plainAcc`,
    body: { amount: 5 },
    direct: (ctx) => executePushStatsEditAction(ctx, { playerName: "plainAcc", amount: 5 }),
    expect: { error: () => errors.adminOnly() },
  },
  {
    name: "push stats transfer by an Administrator",
    setup: [pushBy("requester"), pushSent("plain", 20000)],
    who: "admin",
    method: "POST",
    path: `${S}/push-stats/transfer`,
    body: { from: "plainAcc", to: "adminAcc" },
    direct: (ctx) => executePushStatsTransferAction(ctx, { from: "plainAcc", to: "adminAcc" }),
    expect: "ok",
  },
  {
    name: "push stats transfer by a plain member",
    setup: [pushBy("requester"), pushSent("plain", 20000)],
    who: "plain",
    method: "POST",
    path: `${S}/push-stats/transfer`,
    body: { from: "plainAcc", to: "adminAcc" },
    direct: (ctx) => executePushStatsTransferAction(ctx, { from: "plainAcc", to: "adminAcc" }),
    expect: { error: () => errors.adminOnly() },
  },
  // Scouts
  {
    name: "scout create",
    who: "requester",
    method: "POST",
    path: `${S}/scouts`,
    body: { coords: "70|80", note: "fake?" },
    direct: (ctx) => executeScoutRequestAction(ctx, { coords: "70|80", note: "fake?" }),
    expect: "ok",
  },
  {
    name: "scout create without the request role",
    who: "plain",
    method: "POST",
    path: `${S}/scouts`,
    body: { coords: "70|80", note: "fake?" },
    direct: (ctx) => executeScoutRequestAction(ctx, { coords: "70|80", note: "fake?" }),
    expect: denied("request"),
  },
  {
    name: "scout going",
    setup: [scoutBy("requester")],
    who: "plain",
    method: "PUT",
    path: `${S}/scouts/1/going`,
    body: { time: "13:30:00" },
    direct: (ctx) => executeScoutGoingAction(ctx, { scoutId: 1, time: "13:30:00", displayName: "plain" }),
    expect: "ok",
  },
  {
    name: "scout result",
    setup: [scoutBy("requester")],
    who: "plain",
    method: "POST",
    path: `${S}/scouts/1/result`,
    body: { link: "https://ts31.x3.europe.travian.com/report?id=1" },
    direct: (ctx) => executeScoutResultAction(ctx, { scoutId: 1, link: "https://ts31.x3.europe.travian.com/report?id=1" }),
    expect: "ok",
  },
  // Undo
  {
    name: "undo your own action",
    setup: [stackBy("requester")],
    who: "requester",
    method: "POST",
    path: `${S}/history/1/undo`,
    direct: (ctx) => executeUndoAction(ctx, { actionId: 1 }),
    expect: "ok",
  },
  {
    name: "undo another member's action as a manager",
    setup: [stackBy("requester")],
    who: "manager",
    method: "POST",
    path: `${S}/history/1/undo`,
    direct: (ctx) => executeUndoAction(ctx, { actionId: 1 }),
    expect: "ok",
  },
  {
    name: "undo another member's action as a plain member",
    setup: [stackBy("requester")],
    who: "plain",
    method: "POST",
    path: `${S}/history/1/undo`,
    direct: (ctx) => executeUndoAction(ctx, { actionId: 1 }),
    expect: { error: (ctx) => checkUndoPermission(ctx, DEV.users.requester) },
  },
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  // The fake client cannot post the stack panel, and the stack actions do not catch that.
  vi.spyOn(defenseMessage, "updateGlobalMessage").mockResolvedValue(null);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(() => {
  closeDb();
  process.chdir(originalCwd);
});

describe("request mutations: web equals Discord", () => {
  it.each(CASES)("$name", async (c) => {
    freshWorld();
    for (const step of c.setup ?? []) expect(await step()).toMatchObject({ success: true });
    const web = await call(c.who, c.method, c.path, c.body);
    const afterWeb = snapshot();

    freshWorld();
    for (const step of c.setup ?? []) await step();
    const ctx = discordContext(c.who);
    const direct = await c.direct(ctx);
    const afterDirect = snapshot();

    expect(web.status).toBe(200);
    expect(afterWeb).toEqual(afterDirect);
    if (c.expect === "ok") {
      expect(direct).toMatchObject({ success: true });
      expect(web.json.ok).toBe(true);
      // Only a recorded action (id > 0) offers Undo, as in Discord's confirmation().
      expect(web.json.actionId).toBe("actionId" in direct && direct.actionId > 0 ? direct.actionId : undefined);
    } else {
      const error = c.expect.error(ctx);
      expect(error).toBeTruthy();
      expect(direct).toEqual({ success: false, error });
      expect(web.json).toMatchObject({ ok: false, error });
    }
  });
});

/** One of each route, for the session and membership checks. */
const ROUTES: [string, string, unknown?][] = [
  ["GET", "/stack"],
  ["POST", "/stack", { coords: "1|1", troopsNeeded: 1 }],
  ["POST", "/stack/panel"],
  ["POST", "/stack/1/sent", { troops: 1 }],
  ["PATCH", "/stack/1", { note: "x" }],
  ["DELETE", "/stack/1"],
  ["POST", "/stack/1/move", { position: 1 }],
  ["GET", "/def-calls?status=open"],
  ["GET", "/def-calls/1"],
  ["POST", "/def-calls", { coords: "1|1", landing: "12:00:00" }],
  ["POST", "/def-calls/1/sent", { troops: 1 }],
  ["PUT", "/def-calls/1/contributions", { troops: 0 }],
  ["POST", "/def-calls/1/close"],
  ["GET", "/pushes?status=open"],
  ["GET", "/pushes/1"],
  ["POST", "/pushes", { coords: "1|1", amount: 1 }],
  ["POST", "/pushes/1/sent", { amount: 1 }],
  ["PATCH", "/pushes/1", { amount: 1 }],
  ["POST", "/pushes/1/close"],
  ["DELETE", "/pushes/1"],
  ["PUT", "/pushes/1/contributions/a", { amount: 0 }],
  ["POST", "/pushes/1/transfer", { from: "a", to: "b" }],
  ["GET", "/push-stats"],
  ["GET", "/push-stats/players/a"],
  ["PUT", "/push-stats/players/a", { amount: 0 }],
  ["POST", "/push-stats/transfer", { from: "a", to: "b" }],
  ["GET", "/scouts?status=open"],
  ["POST", "/scouts", { coords: "1|1", note: "x" }],
  ["PUT", "/scouts/1/going", { time: "12:00" }],
  ["POST", "/scouts/1/result", { link: "https://travian.com/r" }],
  ["GET", "/history"],
  ["POST", "/history/1/undo"],
  ["GET", "/overview"],
];

describe("request routes: session and membership", () => {
  it.each(ROUTES)("%s %s", async (method, path, body) => {
    freshWorld();
    expect((await call(null, method, `${S}${path}`, body)).status).toBe(401);
    // The requester is not a member of the other guild.
    expect((await call("requester", method, `/api/g/${DEV.otherGuild}/main${path}`, body)).status).toBe(404);
    // The plain member cannot see the confed.
    expect((await call("plain", method, `/api/g/${DEV.guild}/c1${path}`, body)).status).toBe(404);
  });

  it("answers 400 with the bad fields for an invalid body", async () => {
    freshWorld();
    const res = await call("requester", "POST", `${S}/stack`, { coords: "1|1", troopsNeeded: "lots" });
    expect(res.status).toBe(400);
    expect(res.json.issues).toHaveProperty("troopsNeeded");
    expect((await call("requester", "POST", `${S}/stack/x/sent`, { troops: 1 })).status).toBe(404);
  });
});

describe("request reads", () => {
  it("lists the stack queue in panel order with village info", async () => {
    freshWorld();
    await stackBy("requester", "1|1")();
    await stackBy("requester", "2|2")();
    await stackBy("requester", "3|3")();
    await executeMoveAction(discordContext("manager"), { requestId: 3, toPosition: 1 });
    const { json } = await call("plain", "GET", `${S}/stack`);
    expect(json.requests.map((r: { id: number; position: number }) => [r.id, r.position])).toEqual([
      [3, 1],
      [1, 2],
      [2, 3],
    ]);
    expect(json.requests[0]).toMatchObject({ note: "anti cav", village: { villageName: "V3", playerName: "Target" } });
  });

  it("splits def calls into open, landed and closed", async () => {
    freshWorld();
    await defCallBy("requester", "1|1")();
    await defCallBy("requester", "2|2")();
    await defCallBy("requester", "3|3")();
    // The mocked thread post does not store its thread, so store it here.
    updateChannelInfo(MAIN, 1, "500000000000000001", "500000000000000002");
    setLanded(MAIN, 2, true);
    closeRequest(MAIN, 3);
    const ids = async (status: string) =>
      (await call("plain", "GET", `${S}/def-calls?status=${status}`)).json.map((r: { id: number }) => r.id);
    expect(await ids("open")).toEqual([1]);
    expect(await ids("landed")).toEqual([2]);
    expect(await ids("closed")).toEqual([3]);
    const detail = await call("plain", "GET", `${S}/def-calls/1`);
    expect(detail.json).toMatchObject({ id: 1, status: "open", note: "WW", threadUrl: `https://discord.com/channels/${DEV.guild}/500000000000000001` });
    expect((await call("plain", "GET", `${S}/def-calls/9`)).status).toBe(404);
  });

  it("lists pushes by status with every contributor", async () => {
    freshWorld();
    await pushBy("requester", "1|1")();
    await pushSent("plain", 1000)();
    await pushSent("manager", 3000)();
    await pushBy("requester", "2|2")();
    await executePushCloseAction(discordContext("requester"), { requestId: 2 }, {});
    expect((await call("plain", "GET", `${S}/pushes?status=open`)).json.map((r: { id: number }) => r.id)).toEqual([1]);
    expect((await call("plain", "GET", `${S}/pushes?status=closed`)).json.map((r: { id: number }) => r.id)).toEqual([2]);
    const detail = await call("plain", "GET", `${S}/pushes/1`);
    expect(detail.json.contributors).toEqual([
      { accountName: "managerAcc", resources: 3000 },
      { accountName: "plainAcc", resources: 1000 },
    ]);
    const board = await call("plain", "GET", `${S}/push-stats`);
    expect(board.json.map((r: { accountName: string }) => r.accountName)).toEqual(["managerAcc", "plainAcc"]);
    expect((await call("plain", "GET", `${S}/push-stats/players/plainAcc`)).json).toMatchObject({ totalResources: 1000 });
  });

  it("lists scouts by status", async () => {
    freshWorld();
    await scoutBy("requester")();
    await scoutBy("requester")();
    await executeScoutResultAction(discordContext("plain"), { scoutId: 1, link: "https://travian.com/r" });
    expect((await call("plain", "GET", `${S}/scouts?status=open`)).json.map((r: { id: number }) => r.id)).toEqual([2]);
    expect((await call("plain", "GET", `${S}/scouts?status=done`)).json.map((r: { id: number }) => r.id)).toEqual([1]);
  });

  it("marks which history rows the member may undo, like /undo", async () => {
    freshWorld();
    await stackBy("requester", "1|1")();
    await stackBy("manager", "2|2")();
    await executeUndoAction(discordContext("manager"), { actionId: 2 });
    const rows = async (who: Who) =>
      (await call(who, "GET", `${S}/history`)).json.map((r: { id: number; canUndo: boolean }) => [r.id, r.canUndo]);
    expect(await rows("requester")).toEqual([
      [2, false],
      [1, true],
    ]);
    expect(await rows("plain")).toEqual([
      [2, false],
      [1, false],
    ]);
    expect(await rows("manager")).toEqual([
      [2, false],
      [1, true],
    ]);
    expect((await call("requester", "GET", `${S}/history?limit=1`)).json).toHaveLength(1);
  });

  it("gives every request row its map link and rally-point link", async () => {
    freshWorld();
    await stackBy("requester", "10|20")();
    const [row] = (await call("plain", "GET", `${S}/stack`)).json.requests;
    expect(row.mapUrl).toBe("https://ts31.x3.europe.travian.com/karte.php?x=10&y=20");
    expect(row.village).toMatchObject({
      villageName: "V10",
      targetMapId: 1,
      rallyUrl: "https://ts31.x3.europe.travian.com/build.php?id=39&eventType=1&tt=2&targetMapId=1&gid=16",
    });
  });

  it("names the members a request read mentions", async () => {
    freshWorld();
    const ids = [MEMBERS.requester.userId, MEMBERS.manager.userId, "999999999999999999", "<script>"].join(",");
    const { status, json } = await call("plain", "GET", `/api/g/${DEV.guild}/users?ids=${encodeURIComponent(ids)}`);
    expect(status).toBe(200);
    expect(Object.keys(json).sort()).toEqual([MEMBERS.manager.userId, MEMBERS.requester.userId].sort());
    expect(Object.keys(json[MEMBERS.requester.userId]).sort()).toEqual(["avatarUrl", "displayName", "username"]);
    expect((await call("plain", "GET", `/api/g/${DEV.guild}/users`)).json).toEqual({});
  });

  it("answers an undo with formatted numbers and no Undo of its own", async () => {
    freshWorld();
    await pushBy("requester")();
    await pushSent("plain", 1000)();
    const { status, json } = await call("plain", "POST", `${S}/history/2/undo`);
    expect(status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.actionId).toBeUndefined();
    expect(json.confirm).toContain("Progress: 0/100k.");
  });

  it("gives the overview: open counts, my items, activity", async () => {
    freshWorld();
    await stackBy("requester", "1|1")();
    await stackBy("manager", "2|2")();
    await pushBy("requester")();
    await defCallBy("manager")();
    await scoutBy("requester")();
    const { json } = await call("requester", "GET", `${S}/overview`);
    expect(json.counts).toEqual({ stack: 2, defCalls: 1, pushes: 1, scouts: 1 });
    expect(json.mine).toEqual({ stack: [1], defCalls: [], pushes: [1], scouts: [1] });
    expect(json.activity).toHaveLength(5);
    // The lists the Server home renders (a missing list crashed the page: "defCalls is not iterable").
    expect(json.stack.map((r: { id: number; x: number; y: number }) => [r.id, r.x, r.y])).toEqual([
      [1, 1, 1],
      [2, 2, 2],
    ]);
    expect(json.stack[0]).toMatchObject({ needed: 1000, sent: 0, requesterId: MEMBERS.requester.userId });
    expect(json.defCalls).toEqual([expect.objectContaining({ id: 1, x: 30, y: 40, needed: null, sent: 0 })]);
    expect(json.pushes).toEqual([expect.objectContaining({ id: 1, needed: 100000, sent: 0 })]);
    expect(json.scouts).toEqual([expect.objectContaining({ id: 1, note: "fake?", going: 0 })]);
    expect(json.myAccount).toEqual({ name: `${MEMBERS.requester.username}Acc`, sitters: [] });
    expect(json.mentions).toEqual({ users: expect.any(Object), roles: {}, channels: {} });
  });
});
