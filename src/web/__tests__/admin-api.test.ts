import { EventEmitter } from "events";
import https from "https";
import { ChannelType, PermissionFlagsBits, TextChannel } from "discord.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { originalCwd, tempDir } = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const fs = require("fs") as typeof import("fs");
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const os = require("os") as typeof import("os");
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const path = require("path") as typeof import("path");
  const cwd = process.cwd();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "drama-admin-api-"));
  fs.mkdirSync(path.join(dir, "data"));
  process.chdir(dir);
  return { originalCwd: cwd, tempDir: dir };
});

import { createWebApp, type AppType, type WebAppOptions } from "../app";
import { createDevDirectory, DEV, seedDevData } from "../dev-fixtures";
import { createFakeClient } from "../fake-discord";
import { SESSION_COOKIE } from "../session";
import { closeDb } from "../../db";
import { getGuildConfig, setPermissionRoles, setServerKey } from "../../config/guild-config";
import { errors, success } from "../../actions/messages";
import { executeAccountLinkAction } from "../../actions/account.action";
import { executePermissionChangeAction } from "../../actions/permissions.action";
import { executeReminderAddAction } from "../../actions/reminder.action";
import { executeSetupTimezoneAction, resetAdminPingsForTests } from "../../actions/setup.action";
import { executeStatsAdjustAction } from "../../actions/stats-adjust.action";
import { contextFromMember } from "../context";
import {
  getAllVillageStats,
  getLastResetTime,
  getLeaderboard,
  getUserStats,
  getVillageStats,
  recordContribution,
  resetStats,
} from "../../services/stats";
import { getPlayerByExactName, updateMapData } from "../../services/map-data";
import { recordMapDownloadFailure, recordMapDownloadSuccess } from "../../services/map-status";
import { deleteReminder, getRemindersForGuild } from "../../services/reminder-scheduler";
import { setAccount } from "../../services/player-accounts";
import { querySetup } from "../../queries/setup";

const ORIGIN = "http://localhost";
const DEV_ENV = { NODE_ENV: "test", WEB_DEV_LOGIN: "1", WEB_STATIC_DIR: "/nonexistent" };
const BOTH_ADMIN_USER = "400000000000000099";
const FREE_CATEGORY_ID = "300000000000000020";
const EXTRA_CONFED_CHANNEL_ID = "300000000000000012";

const SAMPLE_MAP_SQL = [
  "INSERT INTO `x_world` VALUES (203,2,200,1,50521,'Capital',855,'PlayerOne',15,'Ally',450,NULL,TRUE,NULL,NULL,NULL);",
  "INSERT INTO `x_world` VALUES (204,10,-20,1,50522,'Hammer',855,'PlayerOne',15,'Ally',320,NULL,FALSE,NULL,NULL,NULL);",
  "INSERT INTO `x_world` VALUES (205,-5,15,3,50523,'Anvil',856,'PlayerTwo',16,'Beta',280,NULL,TRUE,NULL,NULL,NULL);",
].join("\n");

function mockMapSqlDownload(body = SAMPLE_MAP_SQL) {
  return vi.spyOn(https, "get").mockImplementation(((_url: unknown, _opts: unknown, cb?: unknown) => {
    const callback = (typeof _opts === "function" ? _opts : cb) as (res: EventEmitter & { statusCode?: number; resume: () => void }) => void;
    const req = new EventEmitter() as EventEmitter & { destroy: (err?: Error) => void };
    req.destroy = (err?: Error) => {
      if (err) req.emit("error", err);
    };
    const res = new EventEmitter() as EventEmitter & { statusCode?: number; resume: () => void };
    res.statusCode = 200;
    res.resume = vi.fn();
    queueMicrotask(() => {
      callback(res);
      res.emit("data", body);
      res.emit("end");
    });
    return req as unknown as ReturnType<typeof https.get>;
  }) as typeof https.get);
}

function makeClient() {
  const c = DEV.channels;
  return createFakeClient([
    {
      id: DEV.guild,
      name: "Drama Dev",
      ownerId: DEV.users.owner,
      roles: [
        { id: DEV.roles.request, name: "Requesters", color: 0x3498db },
        { id: DEV.roles.manage, name: "Officers", color: 0xe67e22 },
      ],
      channels: [
        { id: c.defense, name: "stack" },
        { id: c.defCalls, name: "def-calls" },
        { id: c.push, name: "push" },
        { id: c.scout, name: "scout" },
        { id: c.confedCategory, name: "BBCTM", type: ChannelType.GuildCategory },
        { id: c.confedDefense, name: "bbctm-stack", parentId: c.confedCategory },
        { id: EXTRA_CONFED_CHANNEL_ID, name: "bbctm-push", parentId: c.confedCategory },
        { id: FREE_CATEGORY_ID, name: "SecondConfed", type: ChannelType.GuildCategory },
      ],
    },
    { id: DEV.otherGuild, name: "Other Server", ownerId: DEV.users.admin },
  ]);
}

function makeDirectory() {
  return createDevDirectory().add(DEV.guild, {
    userId: BOTH_ADMIN_USER,
    username: "bothadmin",
    permissions: PermissionFlagsBits.ManageChannels | PermissionFlagsBits.ManageGuild,
  });
}

function makeApp(options: Partial<WebAppOptions> = {}) {
  return createWebApp({
    client: makeClient(),
    directory: makeDirectory(),
    isReady: () => true,
    env: DEV_ENV,
    ...options,
  });
}

type App = ReturnType<typeof makeApp>;

function cookieFrom(res: Response, name: string): string | undefined {
  return res.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .find((pair) => pair.startsWith(`${name}=`));
}

async function signIn(app: App, userId: string): Promise<string> {
  const res = await app.request("/auth/dev-login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: JSON.stringify({ userId }),
  });
  expect(res.status).toBe(200);
  return cookieFrom(res, SESSION_COOKIE)!;
}

async function req(
  app: App,
  method: string,
  path: string,
  opts: { cookie?: string; body?: unknown } = {}
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (opts.cookie) headers.Cookie = opts.cookie;
  if (method !== "GET" && method !== "HEAD") headers.Origin = ORIGIN;
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  return await app.request(path, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function reqJson(
  app: App,
  method: string,
  path: string,
  opts: { cookie?: string; body?: unknown } = {}
): Promise<any> {
  const res = await req(app, method, path, opts);
  return res.json();
}

beforeAll(async () => {
  expect(process.cwd()).toBe(tempDir);
  seedDevData();
  const spy = mockMapSqlDownload();
  await updateMapData("ts31.x3.europe");
  spy.mockRestore();
});

beforeEach(() => {
  resetAdminPingsForTests();
  setServerKey(DEV.guild, "ts31.x3.europe");
  setPermissionRoles(DEV.guild, "request", [DEV.roles.request]);
  setPermissionRoles(DEV.guild, "manage", [DEV.roles.manage]);
  recordMapDownloadSuccess("ts31.x3.europe");
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const r of getRemindersForGuild(DEV.guild)) {
    deleteReminder(r.id);
  }
});

afterAll(() => {
  for (const r of getRemindersForGuild(DEV.guild)) {
    deleteReminder(r.id);
  }
  closeDb();
  process.chdir(originalCwd);
});

const ALL_ENDPOINTS: Array<{ method: string; path: (g: string, c?: string) => string; body?: unknown; scoped?: boolean }> = [
  // Defense stats
  { method: "GET", path: (g, c = "main") => `/api/g/${g}/${c}/stats/leaderboard`, scoped: true },
  { method: "GET", path: (g, c = "main") => `/api/g/${g}/${c}/stats/users/me`, scoped: true },
  { method: "GET", path: (g, c = "main") => `/api/g/${g}/${c}/stats/players/PlayerOne`, scoped: true },
  { method: "GET", path: (g, c = "main") => `/api/g/${g}/${c}/stats/villages`, scoped: true },
  { method: "GET", path: (g, c = "main") => `/api/g/${g}/${c}/stats/villages/2|200`, scoped: true },
  { method: "GET", path: (g, c = "main") => `/api/g/${g}/${c}/stats/contributions`, scoped: true },
  { method: "POST", path: (g, c = "main") => `/api/g/${g}/${c}/stats/adjust`, body: { coords: "2|200", troops: 100 }, scoped: true },
  { method: "POST", path: (g, c = "main") => `/api/g/${g}/${c}/stats/reset`, body: { confirm: "reset" }, scoped: true },
  // Accounts and sitters
  { method: "GET", path: (g) => `/api/g/${g}/accounts` },
  { method: "PUT", path: (g) => `/api/g/${g}/accounts/link`, body: { name: "TestAcc" } },
  { method: "DELETE", path: (g) => `/api/g/${g}/accounts/link` },
  { method: "POST", path: (g) => `/api/g/${g}/accounts/rename`, body: { old: "A", new: "B" } },
  { method: "POST", path: (g) => `/api/g/${g}/accounts/not-playing` },
  { method: "POST", path: (g) => `/api/g/${g}/accounts/reminder`, body: { channelId: DEV.channels.defense } },
  { method: "POST", path: (g) => `/api/g/${g}/sitters`, body: { names: ["PlayerOne"] } },
  { method: "DELETE", path: (g) => `/api/g/${g}/sitters`, body: { names: ["PlayerOne"] } },
  // Lookup
  { method: "GET", path: (g) => `/api/g/${g}/lookup?q=Player` },
  { method: "GET", path: (g) => `/api/g/${g}/players/855` },
  // Admin: setup, confeds, permissions
  { method: "GET", path: (g) => `/api/g/${g}/setup` },
  { method: "PUT", path: (g) => `/api/g/${g}/setup/server`, body: { key: "ts31.x3.europe" } },
  { method: "PUT", path: (g) => `/api/g/${g}/setup/timezone`, body: { value: "UTC" } },
  { method: "PUT", path: (g, c = "main") => `/api/g/${g}/${c}/setup/channels/defense`, body: { channelId: DEV.channels.defense }, scoped: true },
  { method: "PUT", path: (g, c = "main") => `/api/g/${g}/${c}/setup/scout-role`, body: { roleId: DEV.roles.request }, scoped: true },
  { method: "POST", path: (g, c = "main") => `/api/g/${g}/${c}/setup/finish`, scoped: true },
  { method: "POST", path: (g) => `/api/g/${g}/confeds`, body: { name: "Extra", categoryId: FREE_CATEGORY_ID } },
  { method: "DELETE", path: (g) => `/api/g/${g}/confeds/c99` },
  { method: "POST", path: (g) => `/api/g/${g}/setup/ping-admin`, body: {} },
  { method: "GET", path: (g) => `/api/g/${g}/permissions` },
  { method: "PUT", path: (g) => `/api/g/${g}/permissions/request`, body: { roleIds: [DEV.roles.request] } },
  // Reminders
  { method: "GET", path: (g) => `/api/g/${g}/reminders` },
  { method: "POST", path: (g) => `/api/g/${g}/reminders`, body: { text: "Check", every: 60, from: "10:00", to: "22:00", channelId: DEV.channels.defense } },
  { method: "DELETE", path: (g) => `/api/g/${g}/reminders/1` },
];

describe("auth and membership gates across every endpoint", () => {
  it("returns 401 without a session on all 32 endpoints", async () => {
    const app = makeApp();
    for (const ep of ALL_ENDPOINTS) {
      const res = await req(app, ep.method, ep.path(DEV.guild), { body: ep.body });
      expect(res.status, `${ep.method} ${ep.path(DEV.guild)}`).toBe(401);
    }
  });

  it("returns 404 for a non-member (foreign guild) on all 32 endpoints", async () => {
    const app = makeApp();
    const cookie = await signIn(app, DEV.users.plain);
    for (const ep of ALL_ENDPOINTS) {
      const res = await req(app, ep.method, ep.path(DEV.otherGuild), { cookie, body: ep.body });
      expect(res.status, `${ep.method} ${ep.path(DEV.otherGuild)}`).toBe(404);
    }
  });

  it("returns 404 for a hidden confed on every scoped endpoint", async () => {
    const app = makeApp();
    const cookie = await signIn(app, DEV.users.plain);
    for (const ep of ALL_ENDPOINTS.filter((e) => e.scoped)) {
      const res = await req(app, ep.method, ep.path(DEV.guild, "c1"), { cookie, body: ep.body });
      expect(res.status, `${ep.method} ${ep.path(DEV.guild, "c1")}`).toBe(404);
    }
  });
});

describe("permission gates parity with Discord", () => {
  const ADMIN_ONLY = errors.adminOnly();
  const ADMINISTRATOR_ONLY = errors.administratorOnly();

  it("setup and reminder endpoints deny Manage Channels without Manage Guild, Manage Guild without Manage Channels, and plain members", async () => {
    const app = makeApp();
    mockMapSqlDownload();

    const deniedUsers = [
      { label: "plain", id: DEV.users.plain },
      { label: "Manage Channels only", id: DEV.users.manageChannels },
      { label: "Manage Guild only", id: DEV.users.manageGuild },
    ];
    const allowedUsers = [
      { label: "Manage Channels + Manage Guild", id: BOTH_ADMIN_USER },
      { label: "Administrator", id: DEV.users.admin },
      { label: "guild owner", id: DEV.users.owner },
      { label: "bot owner", id: DEV.users.botOwner },
    ];

    for (const u of deniedUsers) {
      const cookie = await signIn(app, u.id);

      const getSetup = await req(app, "GET", `/api/g/${DEV.guild}/setup`, { cookie });
      expect(getSetup.status, `GET setup (${u.label})`).toBe(403);
      expect(((await getSetup.json()) as { error: string }).error).toBe(ADMIN_ONLY);

      const getRem = await req(app, "GET", `/api/g/${DEV.guild}/reminders`, { cookie });
      expect(getRem.status, `GET reminders (${u.label})`).toBe(403);
      expect(((await getRem.json()) as { error: string }).error).toBe(ADMIN_ONLY);

      const mutations = [
        { method: "PUT", path: `/api/g/${DEV.guild}/setup/server`, body: { key: "ts31.x3.europe" } },
        { method: "PUT", path: `/api/g/${DEV.guild}/setup/timezone`, body: { value: "Europe/Vilnius" } },
        { method: "PUT", path: `/api/g/${DEV.guild}/main/setup/channels/defense`, body: { channelId: DEV.channels.defense } },
        { method: "PUT", path: `/api/g/${DEV.guild}/main/setup/scout-role`, body: { roleId: DEV.roles.request } },
        { method: "POST", path: `/api/g/${DEV.guild}/main/setup/finish` },
        { method: "POST", path: `/api/g/${DEV.guild}/confeds`, body: { name: "NewC", categoryId: FREE_CATEGORY_ID } },
        { method: "DELETE", path: `/api/g/${DEV.guild}/confeds/c1` },
        { method: "POST", path: `/api/g/${DEV.guild}/reminders`, body: { text: "Ping", every: 60, from: "10:00", to: "20:00", channelId: DEV.channels.defense } },
        { method: "DELETE", path: `/api/g/${DEV.guild}/reminders/1` },
      ];

      for (const m of mutations) {
        const res = await req(app, m.method, m.path, { cookie, body: m.body });
        expect(res.status, `${m.method} ${m.path} (${u.label})`).toBe(200);
        expect(await res.json(), `${m.method} ${m.path} (${u.label})`).toMatchObject({ ok: false, error: ADMIN_ONLY });
      }
    }

    for (const u of allowedUsers) {
      const cookie = await signIn(app, u.id);
      expect((await req(app, "GET", `/api/g/${DEV.guild}/setup`, { cookie })).status, `GET setup (${u.label})`).toBe(200);
      expect((await req(app, "GET", `/api/g/${DEV.guild}/reminders`, { cookie })).status, `GET reminders (${u.label})`).toBe(200);

      const tz = await reqJson(app, "PUT", `/api/g/${DEV.guild}/setup/timezone`, { cookie, body: { value: "UTC" } });
      expect(tz.ok, `PUT timezone (${u.label})`).toBe(true);
    }
  });

  it("config-admin endpoints without Manage Guild default allow Manage Channels and deny plain/Manage Guild only", async () => {
    const app = makeApp();
    for (const u of [DEV.users.plain, DEV.users.manageGuild]) {
      const cookie = await signIn(app, u);
      const adj = await reqJson(app, "POST", `/api/g/${DEV.guild}/main/stats/adjust`, { cookie, body: { coords: "2|200", troops: 50 } });
      expect(adj).toMatchObject({ ok: false, error: ADMIN_ONLY });
      const rst = await reqJson(app, "POST", `/api/g/${DEV.guild}/main/stats/reset`, { cookie, body: { confirm: "reset" } });
      expect(rst).toMatchObject({ ok: false, error: ADMIN_ONLY });
      const ren = await reqJson(app, "POST", `/api/g/${DEV.guild}/accounts/rename`, { cookie, body: { old: "A", new: "B" } });
      expect(ren).toMatchObject({ ok: false, error: ADMIN_ONLY });
      const rem = await reqJson(app, "POST", `/api/g/${DEV.guild}/accounts/reminder`, { cookie, body: { channelId: DEV.channels.defense } });
      expect(rem).toMatchObject({ ok: false, error: ADMIN_ONLY });
    }

    // Manage Channels passes checkConfigAdmin (matches Discord isAdmin())
    const mcCookie = await signIn(app, DEV.users.manageChannels);
    const adj = await reqJson(app, "POST", `/api/g/${DEV.guild}/main/stats/adjust`, { cookie: mcCookie, body: { coords: "2|200", troops: 50 } });
    expect(adj.ok).toBe(true);
    const rst = await reqJson(app, "POST", `/api/g/${DEV.guild}/main/stats/reset`, { cookie: mcCookie, body: { confirm: "reset" } });
    expect(rst.ok).toBe(true);
  });

  it("only Administrator, guild owner or bot owner may change permission lists; any member may read them", async () => {
    const app = makeApp();
    const plainCookie = await signIn(app, DEV.users.plain);
    const getPerms = await req(app, "GET", `/api/g/${DEV.guild}/permissions`, { cookie: plainCookie });
    expect(getPerms.status).toBe(200);
    expect(await getPerms.json()).toMatchObject({
      request: [DEV.roles.request],
      manage: [DEV.roles.manage],
    });

    for (const deniedId of [DEV.users.plain, DEV.users.manager, DEV.users.manageChannels, DEV.users.manageGuild, BOTH_ADMIN_USER]) {
      const cookie = await signIn(app, deniedId);
      const res = await req(app, "PUT", `/api/g/${DEV.guild}/permissions/request`, { cookie, body: { roleIds: [] } });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: false, error: ADMINISTRATOR_ONLY });
    }

    for (const allowedId of [DEV.users.admin, DEV.users.owner, DEV.users.botOwner]) {
      const cookie = await signIn(app, allowedId);
      const json = await reqJson(app, "PUT", `/api/g/${DEV.guild}/permissions/request`, {
        cookie,
        body: { roleIds: [DEV.roles.request] },
      });
      expect(json.ok).toBe(true);

      // Parity with direct action call
      const client = makeClient();
      const member = (await makeDirectory().member(DEV.guild, allowedId))!;
      const direct = executePermissionChangeAction(
        contextFromMember(client, member, { guildId: DEV.guild }),
        { permission: "request", set: [DEV.roles.request] }
      );
      expect(direct.success).toBe(true);
      if (direct.success) expect(json.confirm).toBe(direct.confirmText);
    }
  });
});

describe("defense stats endpoints and parity with /stats", () => {
  beforeEach(() => {
    resetStats({ guildId: DEV.guild });
    resetStats({ guildId: DEV.guild, confedId: "c1" });
    setAccount(DEV.guild, DEV.users.plain, "PlayerOne");
    setAccount(DEV.guild, DEV.users.requester, "PlayerTwo");
  });

  it("leaderboard, user, player, villages, village detail and contributions equal /stats numbers", async () => {
    const mainScope = { guildId: DEV.guild };
    const confedScope = { guildId: DEV.guild, confedId: "c1" };
    const before = Date.now();
    recordContribution(mainScope, DEV.users.plain, 2, 200, 1500);
    recordContribution(mainScope, DEV.users.plain, 10, -20, 500);
    recordContribution(mainScope, DEV.users.requester, 2, 200, 3000);
    recordContribution(confedScope, DEV.users.admin, -5, 15, 999);
    const after = Date.now();

    const app = makeApp();
    const cookie = await signIn(app, DEV.users.plain);

    // 1. Leaderboard
    const lbRes = await reqJson(app, "GET", `/api/g/${DEV.guild}/main/stats/leaderboard`, { cookie });
    const expectedLb = getLeaderboard(mainScope);
    expect(lbRes.lastReset).toBe(getLastResetTime(mainScope));
    expect(lbRes.totalTroops).toBe(5000);
    expect(lbRes.entries.map((e: { userId: string; totalTroops: number; villageCount: number }) => ({
      userId: e.userId,
      totalTroops: e.totalTroops,
      villageCount: e.villageCount,
    }))).toEqual(expectedLb);
    expect(lbRes.entries[0]).toMatchObject({ rank: 1, userId: DEV.users.requester, account: "PlayerTwo", totalTroops: 3000 });
    expect(lbRes.users[DEV.users.requester].username).toBe("requester");

    // 2. User stats (`me` and explicit userId)
    const meRes = await reqJson(app, "GET", `/api/g/${DEV.guild}/main/stats/users/me`, { cookie });
    const expectedMe = getUserStats(mainScope, DEV.users.plain)!;
    expect(meRes.totalTroops).toBe(expectedMe.totalTroops);
    expect(meRes.villageCount).toBe(expectedMe.villages.length);
    expect(meRes.villages[0]).toMatchObject({ x: 2, y: 200, troops: 1500, villageName: "Capital", playerName: "PlayerOne" });
    expect(meRes.villages[0].rallyUrl).toContain("targetMapId=203");

    const otherRes = await reqJson(app, "GET", `/api/g/${DEV.guild}/main/stats/users/${DEV.users.admin}`, { cookie });
    expect(otherRes).toMatchObject({ userId: DEV.users.admin, totalTroops: 0, villageCount: 0, villages: [] });

    // 3. Player stats
    const playerRes = await reqJson(app, "GET", `/api/g/${DEV.guild}/main/stats/players/PlayerOne`, { cookie });
    const directPlayer = (await getPlayerByExactName("ts31.x3.europe", "PlayerOne"))!;
    const directCollected = directPlayer.villages.reduce(
      (sum, v) => sum + (getVillageStats(mainScope, v.x, v.y)?.totalTroops ?? 0),
      0
    );
    expect(playerRes.found).toBe(true);
    expect(playerRes.totalCollected).toBe(directCollected);
    expect(playerRes.totalCollected).toBe(5000);
    expect(playerRes.villages).toHaveLength(2);
    expect((await req(app, "GET", `/api/g/${DEV.guild}/main/stats/players/NoSuchPlayer`, { cookie })).status).toBe(404);

    // 4. All villages (`/stats stacks`)
    const villagesRes = await reqJson(app, "GET", `/api/g/${DEV.guild}/main/stats/villages`, { cookie });
    const expectedVillages = getAllVillageStats(mainScope);
    expect(villagesRes.totalTroops).toBe(5000);
    expect(villagesRes.villages.map((v: { x: number; y: number; totalTroops: number; contributorCount: number }) => ({
      x: v.x,
      y: v.y,
      totalTroops: v.totalTroops,
      contributorCount: v.contributorCount,
    }))).toEqual(expectedVillages);

    // 5. Village detail (`/stats village`)
    const villageRes = await reqJson(app, "GET", `/api/g/${DEV.guild}/main/stats/villages/${encodeURIComponent("2|200")}`, { cookie });
    const expectedVillage = getVillageStats(mainScope, 2, 200)!;
    expect(villageRes.totalTroops).toBe(expectedVillage.totalTroops);
    expect(villageRes.contributors.map((c: { userId: string; troops: number }) => ({ userId: c.userId, troops: c.troops }))).toEqual(
      expectedVillage.contributors
    );
    expect((await req(app, "GET", `/api/g/${DEV.guild}/main/stats/villages/notcoords`, { cookie })).status).toBe(400);

    // 6. Contributions time range
    const allContrib = await reqJson(app, "GET", `/api/g/${DEV.guild}/main/stats/contributions?from=${before}&to=${after}`, { cookie });
    expect(allContrib.contributions).toHaveLength(3);
    const futureContrib = await reqJson(app, "GET", `/api/g/${DEV.guild}/main/stats/contributions?from=${after + 60_000}`, { cookie });
    expect(futureContrib.contributions).toHaveLength(0);
    expect((await req(app, "GET", `/api/g/${DEV.guild}/main/stats/contributions?from=not-a-date`, { cookie })).status).toBe(400);

    // 7. Scope isolation: c1 has only 999
    const adminCookie = await signIn(app, DEV.users.admin);
    const c1Lb = await reqJson(app, "GET", `/api/g/${DEV.guild}/c1/stats/leaderboard`, { cookie: adminCookie });
    expect(c1Lb.totalTroops).toBe(999);
  });

  it("stats adjust equals direct action call and reset requires confirm=reset", async () => {
    const app = makeApp();
    const adminCookie = await signIn(app, DEV.users.admin);

    const adjRes = await reqJson(app, "POST", `/api/g/${DEV.guild}/main/stats/adjust`, {
      cookie: adminCookie,
      body: { coords: "2|200", troops: 250, forUserId: DEV.users.plain },
    });
    expect(adjRes.ok).toBe(true);
    expect(adjRes.actionId).toBeTypeOf("number");

    const client = makeClient();
    const member = (await makeDirectory().member(DEV.guild, DEV.users.admin))!;
    const direct = await executeStatsAdjustAction(
      { ...contextFromMember(client, member, { guildId: DEV.guild }), surface: "web" },
      { coords: "2|200", troops: 250, forUserId: DEV.users.plain }
    );
    expect(direct.success).toBe(true);
    if (direct.success) {
      expect(adjRes.confirm).toBe(direct.confirmText);
      expect(adjRes.audit).toBe(direct.actionText);
    }

    // Bad confirm fails validation (400)
    expect((await req(app, "POST", `/api/g/${DEV.guild}/main/stats/reset`, { cookie: adminCookie, body: { confirm: "nope" } })).status).toBe(400);

    const resetRes = await reqJson(app, "POST", `/api/g/${DEV.guild}/main/stats/reset`, { cookie: adminCookie, body: { confirm: "reset" } });
    expect(resetRes).toMatchObject({ ok: true, confirm: expect.stringMatching(/^✅ Defense stats for ts31\.x3\.europe, .* reset\. Past worlds keep theirs\.$/) });
    expect(getLeaderboard({ guildId: DEV.guild })).toEqual([]);
  });
});

describe("accounts and sitters endpoints", () => {
  it("links, lists, renames, unlinks, marks not-playing, manages sitters and posts account reminder", async () => {
    const client = makeClient();
    const channel = client.channels.cache.get(DEV.channels.defense)!;
    // Stub TextChannel send and channels.fetch so executeAccountReminderPostAction succeeds offline
    const sendSpy = vi.fn().mockResolvedValue({ id: "msg-99" });
    Object.setPrototypeOf(channel, TextChannel.prototype);
    (channel as unknown as { send: typeof sendSpy; guildId: string }).send = sendSpy;
    (channel as unknown as { guildId: string }).guildId = DEV.guild;
    vi.spyOn(client.channels, "fetch").mockImplementation(async (id) => (client.channels.cache.get(id) ?? null) as never);

    const app = makeApp({ client });
    const plainCookie = await signIn(app, DEV.users.plain);
    const adminCookie = await signIn(app, DEV.users.admin);

    // Link self
    const linkRes = await reqJson(app, "PUT", `/api/g/${DEV.guild}/accounts/link`, { cookie: plainCookie, body: { name: "AlphaAcc" } });
    const directLink = executeAccountLinkAction(
      { ...contextFromMember(client, (await makeDirectory().member(DEV.guild, DEV.users.plain))!, { guildId: DEV.guild }), surface: "web" },
      { name: "AlphaAcc" }
    );
    expect(linkRes.ok).toBe(true);
    expect(directLink.success).toBe(true);

    // Add sitters
    const addSit = await reqJson(app, "POST", `/api/g/${DEV.guild}/sitters`, { cookie: plainCookie, body: { names: ["PlayerTwo", "AlphaAcc"] } });
    expect(addSit.ok).toBe(true);

    // Read accounts
    const list1 = await reqJson(app, "GET", `/api/g/${DEV.guild}/accounts`, { cookie: plainCookie });
    expect(list1.me).toMatchObject({ userId: DEV.users.plain, account: "AlphaAcc", notPlaying: false, sitting: ["AlphaAcc", "PlayerTwo"] });
    expect(list1.users[DEV.users.plain].username).toBe("plain");

    // Rename (admin)
    const ren = await reqJson(app, "POST", `/api/g/${DEV.guild}/accounts/rename`, { cookie: adminCookie, body: { old: "AlphaAcc", new: "OmegaAcc" } });
    expect(ren.ok).toBe(true);
    expect(ren.confirm).toContain("OmegaAcc");

    // Remove sitter
    const delSit = await reqJson(app, "DELETE", `/api/g/${DEV.guild}/sitters`, { cookie: plainCookie, body: { names: ["PlayerTwo"] } });
    expect(delSit.ok).toBe(true);

    // Unlink
    const unlink = await reqJson(app, "DELETE", `/api/g/${DEV.guild}/accounts/link`, { cookie: plainCookie });
    expect(unlink.ok).toBe(true);
    expect(unlink.confirm).toContain("OmegaAcc");

    // Not playing
    const np = await reqJson(app, "POST", `/api/g/${DEV.guild}/accounts/not-playing`, { cookie: plainCookie });
    expect(np.ok).toBe(true);
    const list2 = await reqJson(app, "GET", `/api/g/${DEV.guild}/accounts`, { cookie: plainCookie });
    expect(list2.me.notPlaying).toBe(true);
    expect(list2.notPlaying).toContain(DEV.users.plain);

    // Post account reminder (admin)
    const remRes = await reqJson(app, "POST", `/api/g/${DEV.guild}/accounts/reminder`, { cookie: adminCookie, body: { channelId: DEV.channels.defense } });
    expect(remRes.ok).toBe(true);
    expect(remRes.mentions.channels[DEV.channels.defense]).toBe("stack");
    expect(sendSpy).toHaveBeenCalledTimes(1);
  });
});

describe("lookup endpoints", () => {
  it("looks up villages by coords, players by name or profile URL, and player detail with population history", async () => {
    const app = makeApp();
    const cookie = await signIn(app, DEV.users.plain);

    const empty = await reqJson(app, "GET", `/api/g/${DEV.guild}/lookup?q=`, { cookie });
    expect(empty).toEqual({ kind: "empty", serverKey: "ts31.x3.europe" });

    const village = await reqJson(app, "GET", `/api/g/${DEV.guild}/lookup?q=${encodeURIComponent("2|200")}`, { cookie });
    expect(village.kind).toBe("village");
    expect(village.village).toMatchObject({
      villageName: "Capital",
      playerName: "PlayerOne",
      allianceName: "Ally",
      population: 450,
      tribe: "Romans",
    });
    expect(village.village.rallyUrl).toContain("targetMapId=203");

    const missingVillage = await reqJson(app, "GET", `/api/g/${DEV.guild}/lookup?q=${encodeURIComponent("99|99")}`, { cookie });
    expect(missingVillage).toMatchObject({ kind: "village", village: null });

    const byName = await reqJson(app, "GET", `/api/g/${DEV.guild}/lookup?q=Player`, { cookie });
    expect(byName.kind).toBe("players");
    expect(byName.players.map((p: { playerName: string }) => p.playerName)).toEqual(["PlayerOne", "PlayerTwo"]);

    const byUrl = await reqJson(app, "GET", `/api/g/${DEV.guild}/lookup?q=${encodeURIComponent("https://ts31.x3.europe.travian.com/profile/855")}`, { cookie });
    expect(byUrl.kind).toBe("players");
    expect(byUrl.players).toHaveLength(1);
    expect(byUrl.players[0].playerName).toBe("PlayerOne");

    const detail = await reqJson(app, "GET", `/api/g/${DEV.guild}/players/855`, { cookie });
    expect(detail.player).toMatchObject({ playerId: 855, playerName: "PlayerOne", totalPopulation: 770, villageCount: 2, tribe: "Romans" });
    expect(detail.villages).toHaveLength(2);
    expect(detail.history.length).toBeGreaterThanOrEqual(1);
    expect(detail.history[0].population).toBe(770);

    expect((await req(app, "GET", `/api/g/${DEV.guild}/players/999999`, { cookie })).status).toBe(404);
    expect((await req(app, "GET", `/api/g/${DEV.guild}/players/abc`, { cookie })).status).toBe(400);
  });
});

describe("setup, confeds, unreachable warning and reminders endpoints", () => {
  it("returns checklist, pickable channels per category, roles, categories and unreachableSince date", async () => {
    const client = makeClient();
    recordMapDownloadFailure("ts31.x3.europe", new Error("getaddrinfo ENOTFOUND ts31.x3.europe.travian.com"), new Date("2026-11-28T12:00:00Z"));

    const directQuery = querySetup(client, DEV.guild);
    expect(directQuery.unreachableSince).toBe("2026-11-28");
    expect(directQuery.unreachableWarning).toBe(errors.serverUnreachable("ts31.x3.europe", "2026-11-28"));

    const app = makeApp({ client });
    const cookie = await signIn(app, DEV.users.admin);
    const data = await reqJson(app, "GET", `/api/g/${DEV.guild}/setup`, { cookie });

    expect(data.serverKey).toBe("ts31.x3.europe");
    expect(data.unreachableSince).toBe("2026-11-28");
    expect(data.unreachableWarning).toBe(errors.serverUnreachable("ts31.x3.europe", "2026-11-28"));
    expect(data.main.status.complete).toBe(true);
    // Main pickable channels exclude channels inside confed categories
    expect(data.main.pickableChannels.map((ch: { id: string }) => ch.id)).not.toContain(DEV.channels.confedDefense);
    expect(data.main.pickableChannels.map((ch: { id: string }) => ch.id)).toContain(DEV.channels.defense);
    // Confed pickable channels include only channels in its category
    expect(data.confeds[0].pickableChannels.map((ch: { id: string }) => ch.id)).toEqual([
      DEV.channels.confedDefense,
      EXTRA_CONFED_CHANNEL_ID,
    ]);
    expect(data.categories).toContainEqual({ id: DEV.channels.confedCategory, name: "BBCTM", takenByConfedId: "c1" });
    expect(data.categories).toContainEqual({ id: FREE_CATEGORY_ID, name: "SecondConfed", takenByConfedId: null });
    expect(data.roles.map((r: { id: string }) => r.id)).not.toContain(DEV.guild);

    // Cleared when server recovers
    recordMapDownloadSuccess("ts31.x3.europe");
    const recovered = await reqJson(app, "GET", `/api/g/${DEV.guild}/setup`, { cookie });
    expect(recovered.unreachableSince).toBeNull();
    expect(recovered.unreachableWarning).toBeNull();
  });

  it("mutates server, timezone, channels, scout role, confeds, finish and ping-admin with direct-action parity", async () => {
    const client = makeClient();
    const sendSpy = vi.fn().mockResolvedValue({ id: "msg-1" });
    for (const ch of client.channels.cache.values()) {
      if (ch.type === ChannelType.GuildText) {
        (ch as unknown as { send: typeof sendSpy }).send = sendSpy;
      }
    }
    vi.spyOn(client.channels, "fetch").mockImplementation(async (id) => (client.channels.cache.get(id) ?? null) as never);
    mockMapSqlDownload();

    const app = makeApp({ client });
    const adminCookie = await signIn(app, DEV.users.admin);
    const plainCookie = await signIn(app, DEV.users.plain);

    const srv = await reqJson(app, "PUT", `/api/g/${DEV.guild}/setup/server`, { cookie: adminCookie, body: { key: "ts31.x3.europe" } });
    expect(srv.ok).toBe(true);

    const tz = await reqJson(app, "PUT", `/api/g/${DEV.guild}/setup/timezone`, { cookie: adminCookie, body: { value: "Europe/Vilnius" } });
    const directTz = executeSetupTimezoneAction(
      { ...contextFromMember(client, (await makeDirectory().member(DEV.guild, DEV.users.admin))!, { guildId: DEV.guild }), surface: "web" },
      { value: "Europe/Vilnius" }
    );
    expect(tz.ok).toBe(true);
    if (directTz.success) expect(tz.confirm).toBe(directTz.confirmText);

    // Channel in right confed category succeeds; wrong category rejected
    const goodCh = await reqJson(app, "PUT", `/api/g/${DEV.guild}/c1/setup/channels/push`, {
      cookie: adminCookie,
      body: { channelId: EXTRA_CONFED_CHANNEL_ID },
    });
    expect(goodCh.ok).toBe(true);
    const badCh = await reqJson(app, "PUT", `/api/g/${DEV.guild}/c1/setup/channels/push`, {
      cookie: adminCookie,
      body: { channelId: DEV.channels.defense },
    });
    expect(badCh.ok).toBe(false);
    expect((await req(app, "PUT", `/api/g/${DEV.guild}/main/setup/channels/bogus`, { cookie: adminCookie, body: { channelId: DEV.channels.defense } })).status).toBe(400);

    // Scout role set & clear
    const setRole = await reqJson(app, "PUT", `/api/g/${DEV.guild}/main/setup/scout-role`, { cookie: adminCookie, body: { roleId: DEV.roles.request } });
    expect(setRole.ok).toBe(true);
    const clearRole = await reqJson(app, "PUT", `/api/g/${DEV.guild}/main/setup/scout-role`, { cookie: adminCookie, body: { roleId: null } });
    expect(clearRole.ok).toBe(true);

    // Confed add & remove
    const addC = await reqJson(app, "POST", `/api/g/${DEV.guild}/confeds`, { cookie: adminCookie, body: { name: "Second", categoryId: FREE_CATEGORY_ID } });
    expect(addC.ok).toBe(true);
    const addedId = getGuildConfig(DEV.guild).confeds!.find((c) => c.name === "Second")!.id;
    const delC = await reqJson(app, "DELETE", `/api/g/${DEV.guild}/confeds/${addedId}`, { cookie: adminCookie });
    expect(delC.ok).toBe(true);

    // Finish setup
    const fin = await reqJson(app, "POST", `/api/g/${DEV.guild}/main/setup/finish`, { cookie: adminCookie });
    expect(fin.ok).toBe(true);
    expect(fin.confirm).toBe(success.setupFinished());

    // Ping admin: plain member allowed; second call within 10m throttled
    sendSpy.mockClear();
    const ping1 = await reqJson(app, "POST", `/api/g/${DEV.guild}/setup/ping-admin`, { cookie: plainCookie, body: {} });
    expect(ping1.ok).toBe(true);
    expect(sendSpy).toHaveBeenCalledTimes(1);
    const ping2 = await reqJson(app, "POST", `/api/g/${DEV.guild}/setup/ping-admin`, { cookie: plainCookie, body: {} });
    expect(ping2.ok).toBe(true);
    expect(ping2.confirm).not.toBe(ping1.confirm);
    expect(sendSpy).toHaveBeenCalledTimes(1);
  });

  it("adds, lists and deletes reminders with direct-action parity", async () => {
    const client = makeClient();
    const app = makeApp({ client });
    const adminCookie = await signIn(app, DEV.users.admin);

    const addRes = await reqJson(app, "POST", `/api/g/${DEV.guild}/reminders`, {
      cookie: adminCookie,
      body: { text: "Send crop", every: 90, from: "10:00", to: "22:00", channelId: DEV.channels.defense },
    });
    expect(addRes.ok).toBe(true);
    expect(addRes.confirm).toContain("1h 30m");

    // Verify direct action parity on same inputs
    const direct = executeReminderAddAction(
      { ...contextFromMember(client, (await makeDirectory().member(DEV.guild, DEV.users.admin))!, { guildId: DEV.guild }), surface: "web" },
      { text: "Send crop", intervalMinutes: 90, fromTime: "10:00", toTime: "22:00", channelId: DEV.channels.defense }
    );
    expect(direct.success).toBe(true);

    const listRes = await reqJson(app, "GET", `/api/g/${DEV.guild}/reminders`, { cookie: adminCookie });
    expect(listRes.reminders).toHaveLength(2);
    expect(listRes.reminders[0]).toMatchObject({
      text: "Send crop",
      channelId: DEV.channels.defense,
      channelName: "stack",
      intervalMinutes: 90,
      intervalLabel: "1h 30m",
    });
    expect(listRes.reminders[0].nextFireAt).toBeGreaterThan(Date.now() - 1000);

    // Rejects non-text channel (category)
    const badCh = await reqJson(app, "POST", `/api/g/${DEV.guild}/reminders`, {
      cookie: adminCookie,
      body: { text: "Bad", every: 60, from: "10:00", to: "22:00", channelId: DEV.channels.confedCategory },
    });
    expect(badCh).toMatchObject({ ok: false, error: errors.notTextChannel() });

    // Delete both
    for (const r of listRes.reminders) {
      const del = await reqJson(app, "DELETE", `/api/g/${DEV.guild}/reminders/${r.id}`, { cookie: adminCookie });
      expect(del.ok).toBe(true);
    }
    expect((await reqJson(app, "GET", `/api/g/${DEV.guild}/reminders`, { cookie: adminCookie })).reminders).toEqual([]);
  });
});

describe("RPC client (hc<AppType>)", () => {
  it("reaches stats, accounts, lookup, setup, permissions and reminders with typed paths", async () => {
    const { hc } = await import("hono/client");
    const app = makeApp();
    const cookie = await signIn(app, DEV.users.admin);
    const client = hc<AppType>("http://localhost", { fetch: app.request, headers: { Cookie: cookie } });

    const lb = await client.api.g[":guildId"][":confed"].stats.leaderboard.$get({
      param: { guildId: DEV.guild, confed: "main" },
    });
    expect(lb.status).toBe(200);

    const acc = await client.api.g[":guildId"].accounts.$get({ param: { guildId: DEV.guild } });
    expect(acc.status).toBe(200);

    const lkp = await client.api.g[":guildId"].lookup.$get({ param: { guildId: DEV.guild }, query: { q: "2|200" } });
    expect(lkp.status).toBe(200);

    const setup = await client.api.g[":guildId"].setup.$get({ param: { guildId: DEV.guild } });
    expect(setup.status).toBe(200);
    const setupBody = await setup.json();
    expect("unreachableSince" in setupBody && setupBody.unreachableSince).toBeNull();

    const perms = await client.api.g[":guildId"].permissions.$get({ param: { guildId: DEV.guild } });
    expect(perms.status).toBe(200);

    const rem = await client.api.g[":guildId"].reminders.$get({ param: { guildId: DEV.guild } });
    expect(rem.status).toBe(200);
  });
});
