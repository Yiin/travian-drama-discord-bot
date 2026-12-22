import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScoutRequest } from "../scout-requests";

const GUILD = "g1";
const KEY = "ts31.x3.europe";
const originalCwd = process.cwd();
let dir: string;

vi.mock("../../config/guild-config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../config/guild-config")>()),
  getScopeConfig: () => ({ serverKey: "ts31.x3.europe" }),
}));

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "scout-menu-"));
  process.chdir(dir);
  const { seedDevMap, DEV_VILLAGES } = await import("../../web/dev-fixtures");
  const spare = { ...DEV_VILLAGES[0], playerId: 300, allianceId: 0, allianceName: "", population: 10 };
  await seedDevMap(KEY, [
    ...DEV_VILLAGES,
    ...Array.from({ length: 30 }, (_, i) => ({
      ...spare, targetMapId: 9000 + i, x: 100 + i, y: 100, villageId: 9000 + i, playerName: "Many", villageName: `V${i}`,
    })),
  ]);
});

afterAll(async () => {
  const { closeDb } = await import("../../db");
  closeDb();
  process.chdir(originalCwd);
  rmSync(dir, { recursive: true, force: true });
});

// Hammer Forge at (101|-88), map id 115790.
const request = { id: 1, x: 101, y: -88, status: "open", going: [] } as unknown as ScoutRequest;

async function render(userId: string, target = request) {
  const { buildScoutSendMenu } = await import("../scout-send-menu");
  const payload = await buildScoutSendMenu({ guildId: GUILD }, target, "m1", userId);
  const parts = (payload.components[0].toJSON() as any).components as any[];
  const controls = parts.filter((p) => p.type === 1).flatMap((p) => p.components);
  return {
    text: parts.filter((p) => p.type === 10).map((p) => p.content).join("\n"),
    links: controls.filter((c) => c.url).map((c) => ({ label: c.label, params: new URL(c.url).searchParams })),
    ids: controls.map((c) => c.custom_id).filter(Boolean),
    select: controls.find((c) => c.options),
  };
}

describe("scout send menu", () => {
  beforeEach(async () => {
    const { setAccount } = await import("../player-accounts");
    setAccount(GUILD, "gaul", "kestrel");
    setAccount(GUILD, "roman", "Ivy");
    setAccount(GUILD, "typo", "Nobody");
    setAccount(GUILD, "many", "Many");
  });

  it("fills the scout of the user's own tribe, from their nearest village", async () => {
    const gaul = await render("gaul");
    expect(gaul.links.map((l) => l.label)).toEqual(["1", "10", "50", "100", "500"]);
    const params = gaul.links[2].params;
    expect(params.get("newdid")).toBe("1001");
    expect(params.get("gid")).toBe("16");
    expect(params.get("eventType")).toBe("3");
    expect(params.get("targetMapId")).toBe("115790");
    expect(params.get("troop[t3]")).toBe("50");
    expect(params.has("troop[t4]")).toBe(false);
    expect(gaul.text).toContain("Pathfinders");

    const roman = await render("roman");
    expect(roman.links[0].params.get("newdid")).toBe("2002");
    expect(roman.links[0].params.get("troop[t4]")).toBe("1");
    expect(roman.links[0].params.has("troop[t3]")).toBe(false);
    expect(roman.ids).toContain("scout_going_button:m1");
  });

  it("keeps the village the user picked, until it is no longer theirs", async () => {
    const { setScoutVillage } = await import("../player-accounts");
    setScoutVillage(GUILD, "gaul", 1003);
    const picked = await render("gaul");
    expect(picked.links[0].params.get("newdid")).toBe("1003");
    expect(picked.select.options.find((o: any) => o.default).value).toBe("1003");
    setScoutVillage(GUILD, "gaul", 4001);
    expect((await render("gaul")).links[0].params.get("newdid")).toBe("1001");
  });

  it("lists at most 25 villages and always the picked one", async () => {
    const { setScoutVillage } = await import("../player-accounts");
    setScoutVillage(GUILD, "many", 9029);
    const { select } = await render("many");
    expect(select.options).toHaveLength(25);
    expect(select.options.filter((o: any) => o.default).map((o: any) => o.value)).toEqual(["9029"]);
  });

  it("opens the form without troops when the user's tribe is unknown", async () => {
    for (const user of ["stranger", "typo"]) {
      const menu = await render(user);
      expect(menu.links).toHaveLength(1);
      expect([...menu.links[0].params.keys()]).toEqual(["gid", "tt", "eventType", "targetMapId"]);
      expect(menu.ids).toContain("account_link:");
    }
  });

  it("says so when the target left the map", async () => {
    const menu = await render("gaul", { ...request, x: 5, y: 5 });
    expect(menu.links).toHaveLength(0);
    expect(menu.text).toContain("not on the map");
  });
});
