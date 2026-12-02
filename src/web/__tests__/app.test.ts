import { mkdtempSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createWebApp, type AppType, type WebAppOptions } from "../app";
import { createDevClient, createDevDirectory, DEV, seedDevData, seedDevWorlds } from "../dev-fixtures";
import { invalidationFor } from "../events";
import { OAUTH_COOKIE } from "../auth";
import { SESSION_COOKIE } from "../session";
import { closeDb } from "../../db";
import { setServerTimezone } from "../../config/guild-config";

const originalCwd = process.cwd();
const ORIGIN = "http://localhost";
const DEV_ENV = { NODE_ENV: "test", WEB_DEV_LOGIN: "1", WEB_STATIC_DIR: "/nonexistent" };

beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "drama-web-"));
  mkdirSync(join(dir, "data"));
  process.chdir(dir);
  seedDevData();
});

afterAll(() => {
  closeDb();
  process.chdir(originalCwd);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function makeApp(options: Partial<WebAppOptions> = {}) {
  return createWebApp({
    client: createDevClient(),
    directory: createDevDirectory(),
    isReady: () => true,
    env: DEV_ENV,
    ...options,
  });
}

type App = ReturnType<typeof makeApp>;

/** The `name=value` pair of a Set-Cookie header. */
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
  const cookie = cookieFrom(res, SESSION_COOKIE);
  expect(cookie).toBeDefined();
  return cookie!;
}

describe("sign-in", () => {
  const oauthEnv = { ...DEV_ENV, DISCORD_CLIENT_ID: "999", DISCORD_CLIENT_SECRET: "s3cret", WEB_BASE_URL: "https://drama.example" };

  it("says sign-in is not configured without a client secret", async () => {
    const res = await makeApp().request("/auth/login");
    expect(res.status).toBe(503);
    expect(await res.text()).toBe("Sign-in is not configured yet.");
  });

  it("redirects to Discord with a state that matches the cookie", async () => {
    const res = await makeApp({ env: oauthEnv }).request("/auth/login?next=/g/1/main");
    expect(res.status).toBe(302);
    const url = new URL(res.headers.get("location")!);
    expect(url.origin + url.pathname).toBe("https://discord.com/oauth2/authorize");
    expect(url.searchParams.get("scope")).toBe("identify");
    expect(url.searchParams.get("redirect_uri")).toBe("https://drama.example/auth/callback");
    const state = url.searchParams.get("state");
    expect(state).toMatch(/^[\w-]{20,}$/);
    const cookie = cookieFrom(res, OAUTH_COOKIE)!;
    const saved = JSON.parse(Buffer.from(cookie.split("=")[1], "base64url").toString());
    expect(saved).toEqual({ state, next: "/g/1/main" });
  });

  it("drops an off-site next path", async () => {
    const res = await makeApp({ env: oauthEnv }).request("/auth/login?next=//evil.example");
    const cookie = cookieFrom(res, OAUTH_COOKIE)!;
    expect(JSON.parse(Buffer.from(cookie.split("=")[1], "base64url").toString()).next).toBe("/");
  });

  it("rejects a callback whose state does not match", async () => {
    const app = makeApp({ env: oauthEnv });
    const login = await app.request("/auth/login");
    const cookie = cookieFrom(login, OAUTH_COOKIE)!;
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const res = await app.request("/auth/callback?code=abc&state=wrong", { headers: { Cookie: cookie } });
    expect(res.status).toBe(400);
    expect(cookieFrom(res, SESSION_COOKIE)).toBeUndefined();
    const noCookie = await app.request("/auth/callback?code=abc&state=wrong");
    expect(noCookie.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("signs in on a good callback and keeps no Discord token", async () => {
    const app = makeApp({ env: oauthEnv });
    const login = await app.request("/auth/login?next=/g/x");
    const state = new URL(login.headers.get("location")!).searchParams.get("state");
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ access_token: "tok" }))
        .mockResolvedValueOnce(Response.json({ id: DEV.users.plain, username: "plain", global_name: "Plain", avatar: null }))
    );
    const res = await app.request(`/auth/callback?code=abc&state=${state}`, {
      headers: { Cookie: cookieFrom(login, OAUTH_COOKIE)! },
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/g/x");
    const session = cookieFrom(res, SESSION_COOKIE)!;
    const me = await app.request("/api/me", { headers: { Cookie: session } });
    expect(await me.json()).toEqual({ id: DEV.users.plain, username: "Plain", avatarUrl: null });
  });

  it("refuses the dev login in production mode", async () => {
    const app = makeApp({ env: { ...DEV_ENV, NODE_ENV: "production" } });
    const res = await app.request("/auth/dev-login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({ userId: DEV.users.admin }),
    });
    expect(res.status).toBe(404);
    expect(cookieFrom(res, SESSION_COOKIE)).toBeUndefined();
  });

  it("signs out", async () => {
    const app = makeApp();
    const cookie = await signIn(app, DEV.users.plain);
    const out = await app.request("/auth/logout", { method: "POST", headers: { Cookie: cookie, Origin: ORIGIN } });
    expect(out.status).toBe(204);
    expect((await app.request("/api/me", { headers: { Cookie: cookie } })).status).toBe(401);
  });
});

describe("api", () => {
  it("answers 401 without a session", async () => {
    const app = makeApp();
    for (const path of ["/api/me", "/api/me/guilds", `/api/g/${DEV.guild}/main/me`, `/api/events?guild=${DEV.guild}`]) {
      expect((await app.request(path)).status, path).toBe(401);
    }
  });

  it("lists only guilds where the member is in the directory", async () => {
    const app = makeApp();
    type GuildRow = { id: string; confeds: unknown; roles: { name: string }[] };
    const guilds = async (userId: string) =>
      (await (await app.request("/api/me/guilds", { headers: { Cookie: await signIn(app, userId) } })).json()) as GuildRow[];
    const plain = await guilds(DEV.users.plain);
    expect(plain.map((g) => g.id)).toEqual([DEV.guild]);
    expect(plain[0].confeds).toEqual([{ id: "main", name: "Main" }]);

    const admin = await guilds(DEV.users.admin);
    expect(admin.map((g) => g.id)).toEqual([DEV.guild, DEV.otherGuild]);
    expect(admin[0].confeds).toEqual([
      { id: "main", name: "Main" },
      { id: "c1", name: "BBCTM" },
    ]);

    const manager = await guilds(DEV.users.manager);
    expect(manager[0].roles.map((r) => r.name)).toEqual(["Officers", "Requesters"]);
  });

  it("gives every member the server's time zone", async () => {
    const app = makeApp();
    const cookie = await signIn(app, DEV.users.plain);
    const zone = async () =>
      ((await (await app.request("/api/me/guilds", { headers: { Cookie: cookie } })).json()) as { timezone: string | null }[])[0].timezone;
    setServerTimezone(DEV.guild, null);
    expect(await zone()).toBeNull();
    setServerTimezone(DEV.guild, "Europe/Vilnius");
    expect(await zone()).toBe("Europe/Vilnius");
    setServerTimezone(DEV.guild, null);
  });

  it("lists worlds and reads stats from the current world unless one is picked", async () => {
    seedDevWorlds();
    const app = makeApp();
    const cookie = await signIn(app, DEV.users.plain);
    const get = async (path: string) => {
      const res = await app.request(`/api/g/${DEV.guild}/main${path}`, { headers: { Cookie: cookie } });
      return { status: res.status, body: await res.json() };
    };
    const worlds = (await get("/stats/worlds")).body as { id: string; label: string; current: boolean }[];
    expect(worlds.map((w) => w.current)).toEqual([true, false, false]);
    expect(worlds[1].label).toMatch(/started Sep 2025$/);
    type Board = { totalTroops: number };
    const current = (await get("/stats/leaderboard")).body as Board;
    expect(await get(`/stats/leaderboard?world=${encodeURIComponent(worlds[0].id)}`)).toEqual({ status: 200, body: current });
    const past = (await get(`/stats/leaderboard?world=${encodeURIComponent(worlds[1].id)}`)).body as Board;
    expect(past.totalTroops).toBe(4200 + 2600 + 3100 + 900);
    expect(current.totalTroops).not.toBe(past.totalTroops);
    const earlier = (await get(`/stats/leaderboard?world=${encodeURIComponent(worlds[2].id)}`)).body as Board;
    expect(earlier.totalTroops).toBe(1500);
    const pastPush = (await get(`/push-stats?world=${encodeURIComponent(worlds[1].id)}`)).body as { accountName: string }[];
    expect(pastPush.map((r) => r.accountName)).toEqual(["Kestrel", "Ivy"]);
    expect((await get("/stats/leaderboard?world=nope@2020-01-01")).status).toBe(400);
  });

  it("gives 404 for a hidden confed, an unknown confed and a foreign guild", async () => {
    const app = makeApp();
    const cookie = await signIn(app, DEV.users.plain);
    const get = (path: string) => app.request(path, { headers: { Cookie: cookie } });
    expect((await get(`/api/g/${DEV.guild}/main/me`)).status).toBe(200);
    expect((await get(`/api/g/${DEV.guild}/c1/me`)).status).toBe(404);
    expect((await get(`/api/g/${DEV.guild}/c9/me`)).status).toBe(404);
    expect((await get(`/api/g/${DEV.otherGuild}/main/me`)).status).toBe(404);
    expect((await get(`/api/g/${DEV.otherGuild}/members?q=a`)).status).toBe(404);
    expect((await get(`/api/events?guild=${DEV.otherGuild}`)).status).toBe(404);
  });

  it("gives permission hints from the same checks as Discord", async () => {
    const app = makeApp();
    const hints = async (userId: string) =>
      (await app.request(`/api/g/${DEV.guild}/main/me`, { headers: { Cookie: await signIn(app, userId) } })).json();
    expect(await hints(DEV.users.plain)).toEqual({
      canRequest: false,
      canManage: false,
      isAdministrator: false,
      isConfigAdmin: false,
      canSetup: false,
    });
    expect(await hints(DEV.users.manager)).toMatchObject({ canRequest: true, canManage: true, isConfigAdmin: false });
    expect(await hints(DEV.users.owner)).toEqual({
      canRequest: true,
      canManage: true,
      isAdministrator: true,
      isConfigAdmin: true,
      canSetup: true,
    });
  });

  it("blocks a mutation from a foreign Origin", async () => {
    const app = makeApp();
    const cookie = await signIn(app, DEV.users.admin);
    const post = (headers: Record<string, string>) =>
      app.request("/auth/logout", { method: "POST", headers: { Cookie: cookie, ...headers } });
    expect((await post({ Origin: "https://evil.example" })).status).toBe(403);
    expect((await post({})).status).toBe(403);
    expect((await app.request(`/api/g/${DEV.guild}/main/stack`, { method: "POST", headers: { Cookie: cookie, Origin: "https://evil.example", "Content-Type": "application/json" }, body: "{}" })).status).toBe(403);
    expect((await post({ Origin: ORIGIN })).status).toBe(204);
  });

  it("answers 503 until the Discord client is ready", async () => {
    let ready = false;
    const app = makeApp({ isReady: () => ready });
    expect((await app.request("/healthz")).status).toBe(503);
    expect((await app.request("/api/me")).status).toBe(503);
    ready = true;
    expect((await app.request("/healthz")).status).toBe(200);
  });
});

describe("live events", () => {
  it("maps store writes to query keys", () => {
    expect(invalidationFor({ table: "stack_queue", key: `${DEV.guild}:c1` })).toEqual({
      guildId: DEV.guild,
      keys: [
        ["stack", DEV.guild, "c1"],
        ["overview", DEV.guild, "c1"],
      ],
    });
    expect(invalidationFor({ table: "guild_config", key: DEV.guild })?.keys[0]).toEqual(["setup", DEV.guild]);
    expect(invalidationFor({ table: "web_sessions", key: "x" })).toBeNull();
  });

  it("sends an invalidate event after a doc-store write", async () => {
    const app = makeApp();
    const cookie = await signIn(app, DEV.users.plain);
    const res = await app.request(`/api/events?guild=${DEV.guild}`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let text = "";
    const readUntil = async (needle: string) => {
      while (!text.includes(needle)) {
        const { value, done } = await reader.read();
        if (done) throw new Error(`stream ended before ${needle}: ${text}`);
        text += decoder.decode(value);
      }
    };
    await readUntil("event: ready");
    setServerTimezone(DEV.guild, "Europe/Vilnius");
    setServerTimezone(DEV.guild, "Europe/London");
    await readUntil("event: invalidate");
    await readUntil("\n\n");
    const data = JSON.parse(text.split("event: invalidate\ndata: ")[1].split("\n")[0]);
    expect(data.keys).toContainEqual(["setup", DEV.guild]);
    // Two writes inside 250 ms give one event.
    expect(text.split("event: invalidate").length).toBe(2);
    await reader.cancel();
  });
});

describe("RPC client", () => {
  it("reaches routes through hc<AppType>", async () => {
    const { hc } = await import("hono/client");
    const app = makeApp();
    const cookie = await signIn(app, DEV.users.manager);
    const client = hc<AppType>("http://localhost", { fetch: app.request, headers: { Cookie: cookie } });
    const me = await client.api.me.$get();
    expect(me.status).toBe(200);
    const hints = await client.api.g[":guildId"][":confed"].me.$get({ param: { guildId: DEV.guild, confed: "main" } });
    expect((await hints.json()).canManage).toBe(true);
  });
});
