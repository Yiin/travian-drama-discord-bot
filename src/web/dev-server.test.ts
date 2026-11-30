import { existsSync, mkdtempSync, mkdirSync, rmSync } from "fs";
import https from "https";
import { tmpdir } from "os";
import { join } from "path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDb } from "../db";
import { getMapsDir, setMapDataDir } from "../services/map-data";
import { createWebApp } from "./app";
import {
  createDevClient,
  createDevDirectory,
  DEV,
  DEV_SERVER_KEY,
  seedDevData,
  seedDevMap,
  seedDevRequests,
} from "./dev-fixtures";
import { installDevRestStub } from "./dev-rest";
import { SESSION_COOKIE } from "./session";

const originalCwd = process.cwd();
const ORIGIN = "http://localhost";
const S = `/api/g/${DEV.guild}/main`;
const G = `/api/g/${DEV.guild}`;

let devRoot: string;
let app: ReturnType<typeof createWebApp>;

function cookieFrom(res: Response, name: string): string {
  const pair = res.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .find((p) => p.startsWith(`${name}=`));
  expect(pair).toBeDefined();
  return pair!;
}

async function signIn(userId: string): Promise<string> {
  const res = await app.request("/auth/dev-login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: JSON.stringify({ userId }),
  });
  expect(res.status).toBe(200);
  return cookieFrom(res, SESSION_COOKIE);
}

beforeAll(async () => {
  devRoot = mkdtempSync(join(tmpdir(), "drama-webdev-"));
  mkdirSync(join(devRoot, "data"), { recursive: true });
  process.chdir(devRoot);
  setMapDataDir(join(devRoot, "data"));

  seedDevData();
  await seedDevMap();
  seedDevRequests();

  app = createWebApp({
    client: installDevRestStub(createDevClient()),
    directory: createDevDirectory(),
    isReady: () => true,
    env: { NODE_ENV: "test", WEB_DEV_LOGIN: "1", WEB_STATIC_DIR: "/nonexistent" },
  });
});

afterAll(() => {
  setMapDataDir(null);
  closeDb();
  process.chdir(originalCwd);
  rmSync(devRoot, { recursive: true, force: true });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("web:dev offline environment", () => {
  it("seeds the fixture map inside the dev data folder without touching repo data/", () => {
    const hash = DEV_SERVER_KEY.replace(/\./g, "_");
    expect(getMapsDir()).toBe(join(devRoot, "data", "maps"));
    expect(existsSync(join(devRoot, "data", "maps", `${hash}.db`))).toBe(true);
    expect(existsSync(join(devRoot, "data", "maps", `${hash}.meta.json`))).toBe(true);
  });

  it("seeds def-call landingAt timestamps in Unix seconds within a day of now", async () => {
    const cookie = await signIn(DEV.users.requester);
    const res = await app.request(`${S}/def-calls?status=open`, {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(200);
    const calls = (await res.json()) as { id: number; landingAt: number }[];
    expect(calls.length).toBeGreaterThanOrEqual(2);
    const nowSec = Math.floor(Date.now() / 1000);
    const oneDaySec = 24 * 60 * 60;
    for (const call of calls) {
      expect(call.landingAt).toBeGreaterThan(nowSec - oneDaySec);
      expect(call.landingAt).toBeLessThan(nowSec + oneDaySec);
    }
  });

  it("answers lookup by coords, player name, and player id from the seeded map offline", async () => {
    const httpsSpy = vi.spyOn(https, "get");
    const cookie = await signIn(DEV.users.requester);

    const byCoords = await app.request(`${G}/lookup?q=${encodeURIComponent("12|-34")}`, {
      headers: { Cookie: cookie },
    });
    expect(byCoords.status).toBe(200);
    expect(await byCoords.json()).toMatchObject({
      kind: "village",
      serverKey: DEV_SERVER_KEY,
      village: {
        x: 12,
        y: -34,
        villageName: "Falcon Peak",
        playerName: "Kestrel",
        allianceName: "DRAMA",
      },
    });

    const byName = await app.request(`${G}/lookup?q=Kestrel`, { headers: { Cookie: cookie } });
    expect(byName.status).toBe(200);
    expect(await byName.json()).toMatchObject({
      kind: "players",
      players: [expect.objectContaining({ playerName: "Kestrel", villageCount: 3 })],
    });

    const playerDetail = await app.request(`${G}/players/101`, { headers: { Cookie: cookie } });
    expect(playerDetail.status).toBe(200);
    expect(await playerDetail.json()).toMatchObject({
      player: expect.objectContaining({ playerName: "Kestrel", tribe: "Gauls" }),
      villages: expect.arrayContaining([expect.objectContaining({ villageName: "Falcon Peak" })]),
    });

    expect(httpsSpy).not.toHaveBeenCalled();
  });

  it("creates stack, def-call, scout, and push requests offline and resolves member mentions", async () => {
    const httpsSpy = vi.spyOn(https, "get");
    const cookie = await signIn(DEV.users.manager);
    const headers = { "Content-Type": "application/json", Origin: ORIGIN, Cookie: cookie };

    const stackRes = await app.request(`${S}/stack`, {
      method: "POST",
      headers,
      body: JSON.stringify({ coords: "10|20", troopsNeeded: 5000, note: "hold gate" }),
    });
    expect(stackRes.status).toBe(200);
    const stackJson = (await stackRes.json()) as {
      ok: boolean;
      confirm: string;
      mentions: { users: Record<string, string> };
    };
    expect(stackJson.ok).toBe(true);
    expect(stackJson.confirm).toContain("South Outpost");
    expect(stackJson.mentions.users[DEV.users.manager]).toBe("manager");

    const sentRes = await app.request(`${S}/stack/1/sent`, {
      method: "POST",
      headers,
      body: JSON.stringify({ troops: 1500 }),
    });
    expect(sentRes.status).toBe(200);
    expect(((await sentRes.json()) as { ok: boolean }).ok).toBe(true);

    const defRes = await app.request(`${S}/def-calls`, {
      method: "POST",
      headers,
      body: JSON.stringify({ coords: "-15|25", landing: "23:55:00", note: "incoming", limit: 15000 }),
    });
    expect(defRes.status).toBe(200);
    const defJson = (await defRes.json()) as {
      ok: boolean;
      confirm: string;
      mentions: { channels: Record<string, string> };
    };
    expect(defJson.ok).toBe(true);
    expect(defJson.confirm).toContain("West Gate");
    expect(Object.values(defJson.mentions.channels)).toEqual([expect.stringContaining("def--15|25-")]);

    const scoutRes = await app.request(`${S}/scouts`, {
      method: "POST",
      headers,
      body: JSON.stringify({ coords: "30|-40", note: "check hammer" }),
    });
    expect(scoutRes.status).toBe(200);
    const scoutJson = (await scoutRes.json()) as {
      ok: boolean;
      confirm: string;
      mentions: { users: Record<string, string> };
    };
    expect(scoutJson.ok).toBe(true);
    expect(scoutJson.confirm).toContain("Red Bastion");
    expect(scoutJson.mentions.users[DEV.users.manager]).toBe("manager");

    const pushRes = await app.request(`${S}/pushes`, {
      method: "POST",
      headers,
      body: JSON.stringify({ coords: "10|20", amount: 500000 }),
    });
    expect(pushRes.status).toBe(200);
    expect(((await pushRes.json()) as { ok: boolean }).ok).toBe(true);

    // Follow-up mutations that fetch/edit/archive messages & threads work offline too.
    const defCloseRes = await app.request(`${S}/def-calls/3/close`, { method: "POST", headers });
    expect(defCloseRes.status).toBe(200);
    expect(((await defCloseRes.json()) as { ok: boolean }).ok).toBe(true);

    const scoutGoingRes = await app.request(`${S}/scouts/2/going`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ time: "23:45" }),
    });
    expect(scoutGoingRes.status).toBe(200);
    expect(((await scoutGoingRes.json()) as { ok: boolean }).ok).toBe(true);

    // Overview resolves member names for seeded requesters, sitters, and recent activity.
    const overviewRes = await app.request(`${S}/overview`, { headers: { Cookie: cookie } });
    expect(overviewRes.status).toBe(200);
    const overview = (await overviewRes.json()) as {
      activity: { userId: string }[];
      mentions: { users: Record<string, string> };
    };
    expect(overview.activity.length).toBeGreaterThan(0);
    expect(overview.mentions.users[DEV.users.requester]).toBe("requester");
    expect(overview.mentions.users[DEV.users.manager]).toBe("manager");
    expect(overview.mentions.users[DEV.users.admin]).toBe("admin");

    expect(httpsSpy).not.toHaveBeenCalled();
  });
});
