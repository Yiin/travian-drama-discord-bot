import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { ButtonStyle } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { errors } from "../../actions/messages";
import type { GuildConfig } from "../../config/guild-config";
import { exportLegacyJson, seedLegacyJson } from "../../__tests__/helpers/legacy-data";

const originalCwd = process.cwd();
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "drama-map-status-"));
  mkdirSync(join(dir, "data"));
  process.chdir(dir);
  vi.resetModules();
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
  process.chdir(originalCwd);
});

describe("classifyMapError", () => {
  it("classifies DNS, timeout, HTTP, network, empty, and unknown errors", async () => {
    const { classifyMapError } = await import("../map-status");

    const dnsWithCode = Object.assign(new Error("getaddrinfo ENOTFOUND ts30.x3.america.travian.com"), {
      code: "ENOTFOUND",
    });
    expect(classifyMapError(dnsWithCode)).toEqual({ kind: "dns", code: "ENOTFOUND" });
    expect(classifyMapError(new Error("getaddrinfo ENOTFOUND ts31.x3.europe.travian.com"))).toEqual({
      kind: "dns",
      code: "ENOTFOUND",
    });

    expect(classifyMapError(new Error("Timed out downloading map.sql after 15000ms"))).toEqual({
      kind: "timeout",
      code: "TIMEOUT",
    });
    expect(classifyMapError(new Error("Failed to download map.sql: HTTP 404"))).toEqual({
      kind: "http",
      code: "HTTP 404",
    });
    expect(classifyMapError(Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }))).toEqual({
      kind: "network",
      code: "ECONNREFUSED",
    });
    expect(classifyMapError(new Error("No villages parsed from map.sql for finals"))).toEqual({
      kind: "empty",
      code: "EMPTY",
    });
    expect(classifyMapError(new TypeError("unexpected boom"))).toEqual({
      kind: "unknown",
      code: "unexpected boom",
    });
  });
});

describe("map download status persistence", () => {
  it("persists failure and ok status across restarts and preserves firstFailedAt", async () => {
    const status = await import("../map-status");

    const day1 = new Date("2026-10-09T00:05:00.000Z");
    const day2 = new Date("2026-10-10T00:05:00.000Z");
    const day3 = new Date("2026-10-11T00:05:00.000Z");

    const dnsErr = Object.assign(new Error("getaddrinfo ENOTFOUND ts30.x3.america.travian.com"), {
      code: "ENOTFOUND",
    });
    status.recordMapDownloadFailure("ts30.x3.america", dnsErr, day1);
    status.recordMapDownloadFailure("ts30.x3.america", dnsErr, day2);

    expect(existsSync(join(dir, "data", "maps", "status.json"))).toBe(true);

    // Simulate process restart
    vi.resetModules();
    const reloaded = await import("../map-status");

    expect(reloaded.getMapDownloadStatus("ts30.x3.america")).toEqual({
      status: "error",
      errorKind: "dns",
      errorCode: "ENOTFOUND",
      firstFailedAt: "2026-10-09T00:05:00.000Z",
      lastAttemptAt: "2026-10-10T00:05:00.000Z",
    });
    expect(reloaded.getUnreachableSince("ts30.x3.america")).toBe("2026-10-09");

    // Subsequent success clears the unreachable state
    reloaded.recordMapDownloadSuccess("ts30.x3.america", day3);
    expect(reloaded.getMapDownloadStatus("ts30.x3.america")).toEqual({
      status: "ok",
      updatedAt: "2026-10-11T00:05:00.000Z",
    });
    expect(reloaded.getUnreachableSince("ts30.x3.america")).toBeNull();
  });

  it("handles missing or corrupt status.json gracefully", async () => {
    const status = await import("../map-status");
    expect(status.getMapDownloadStatus("ts30.x3.america")).toBeNull();
    expect(status.getUnreachableSince("ts30.x3.america")).toBeNull();

    mkdirSync(join(dir, "data", "maps"), { recursive: true });
    writeFileSync(join(dir, "data", "maps", "status.json"), "{not-valid-json");
    expect(status.getMapDownloadStatus("ts30.x3.america")).toBeNull();
  });
});

describe("map-scheduler status recording and concise logging", () => {
  it("logs a dead server as one short warn line without a stack trace and leaves guilds.json untouched", async () => {
    const initialGuilds = {
      g1: { serverKey: "ts30.x3.america", defenseChannelId: "10" },
      g2: { serverKey: "finals", defenseChannelId: "20" },
    };
    await seedLegacyJson("guilds.json", initialGuilds);

    const dnsErr = Object.assign(new Error("getaddrinfo ENOTFOUND ts30.x3.america.travian.com"), {
      code: "ENOTFOUND",
    });
    vi.doMock("../map-data", () => ({
      updateMapData: vi.fn(async (key: string) => {
        if (key === "ts30.x3.america") throw dnsErr;
      }),
      needsRefresh: vi.fn(() => true),
    }));
    vi.doMock("../worlds", () => ({ syncLobbyWorlds: vi.fn(async () => []) }));

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});

    const scheduler = await import("../map-scheduler");
    const status = await import("../map-status");

    await scheduler.updateAllServers();

    // Dead server recorded as error, live server recorded as ok
    expect(status.getMapDownloadStatus("ts30.x3.america")?.status).toBe("error");
    expect(status.getMapDownloadStatus("finals")?.status).toBe("ok");

    // Logged one concise warn line, no console.error stack trace
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const [warnLine] = warnSpy.mock.calls[0];
    expect(warnLine).toContain("ts30.x3.america");
    expect(warnLine).toContain("ENOTFOUND");
    expect(warnLine).not.toContain("\n");

    // Guild config was not modified automatically
    expect(await exportLegacyJson("guilds.json")).toEqual(initialGuilds);
  });

  it("still logs unexpected unknown errors via console.error", async () => {
    const boom = new TypeError("unexpected internal bug");
    vi.doMock("../map-data", () => ({
      updateMapData: vi.fn(async () => {
        throw boom;
      }),
      needsRefresh: vi.fn(() => true),
    }));
    vi.doMock("../worlds", () => ({ syncLobbyWorlds: vi.fn(async () => []) }));

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const scheduler = await import("../map-scheduler");
    await scheduler.refreshServer("finals");

    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith("[MapScheduler] Failed to update finals:", boom);
  });
});

describe("setup show and setup panel unreachable server warnings", () => {
  it("flags an unreachable server in /setup show, setup panel, confed panel, and footer", async () => {
    const status = await import("../map-status");
    const setupPanel = await import("../setup-panel");

    const config: GuildConfig = {
      serverKey: "ts30.x3.america",
      defenseChannelId: "10",
      confeds: [{ id: "c1", name: "BBCTM", categoryId: "99", defenseChannelId: "100" }],
    };
    await seedLegacyJson("guilds.json", { g1: config });

    const expectedMsg = errors.serverUnreachable("ts30.x3.america", "2026-10-09");
    expect(expectedMsg).toBe(
      "⚠️ **Server `ts30.x3.america` could not be reached since 2026-10-09.** Set the new server with `/setup server`.",
    );

    // Before failure is recorded: no warning
    expect(setupPanel.buildSetupSummary("g1")).not.toContain("could not be reached");
    expect(setupPanel.buildSetupFooter(config)).toContain("✅ Server set");

    // Record failure
    status.recordMapDownloadFailure(
      "ts30.x3.america",
      Object.assign(new Error("getaddrinfo ENOTFOUND ts30.x3.america.travian.com"), { code: "ENOTFOUND" }),
      new Date("2026-10-09T00:05:00.000Z"),
    );

    // /setup show
    const summary = setupPanel.buildSetupSummary("g1");
    expect(summary).toContain("⚠️ **Travian server:** `ts30.x3.america`");
    expect(summary).toContain(expectedMsg);
    expect(summary).toContain("⚠️ Server unreachable");

    // Main setup panel
    const panelJson = setupPanel.buildSetupPanel(config, { scope: { guildId: "g1" } }).toJSON() as any;
    const serialized = JSON.stringify(panelJson);
    expect(serialized).toContain(expectedMsg);
    expect(serialized).toContain("⚠️ Server unreachable");

    // Change server button becomes Primary to highlight the fix
    const buttons = panelJson.components
      .filter((c: any) => c.type === 1)
      .flatMap((row: any) => row.components);
    const serverBtn = buttons.find((c: any) => c.custom_id === setupPanel.SETUP_SERVER_BUTTON_ID);
    expect(serverBtn.style).toBe(ButtonStyle.Primary);

    // Still within Discord's 40-component limit
    const count = (c: any): number => 1 + (c.components ?? []).reduce((n: number, child: any) => n + count(child), 0);
    expect(count(panelJson)).toBeLessThanOrEqual(40);

    // Confed setup panel also mentions unreachable server
    const confedJson = setupPanel.buildSetupPanel(config, { scope: { guildId: "g1", confedId: "c1" } }).toJSON();
    expect(JSON.stringify(confedJson)).toContain(expectedMsg);

    // Recovery clears warning everywhere
    status.recordMapDownloadSuccess("ts30.x3.america", new Date("2026-10-10T00:05:00.000Z"));
    expect(setupPanel.buildSetupSummary("g1")).not.toContain("could not be reached");
    expect(setupPanel.buildSetupFooter(config)).toContain("✅ Server set");
    const recoveredPanel = setupPanel.buildSetupPanel(config, { scope: { guildId: "g1" } }).toJSON() as any;
    expect(JSON.stringify(recoveredPanel)).not.toContain("could not be reached");
    const recoveredBtn = recoveredPanel.components
      .filter((c: any) => c.type === 1)
      .flatMap((row: any) => row.components)
      .find((c: any) => c.custom_id === setupPanel.SETUP_SERVER_BUTTON_ID);
    expect(recoveredBtn.style).toBe(ButtonStyle.Secondary);
  });
});
