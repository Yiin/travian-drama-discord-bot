import type { Client } from "discord.js";
import { mkdtempSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const updateDefCallCard = vi.fn();
const refreshHubChannel = vi.fn();

vi.mock("../def-calls-message", () => ({
  updateDefCallCard,
  refreshHubChannel,
}));

const originalCwd = process.cwd();
const SCOPE = { guildId: "guild-1" };
const CLIENT = {} as unknown as Client;

function discordError(code: number, message: string): Error & { code: number } {
  return Object.assign(new Error(message), { code });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-30T20:00:00Z"));
  const dir = mkdtempSync(join(tmpdir(), "drama-landing-"));
  mkdirSync(join(dir, "data"));
  process.chdir(dir);
  vi.resetModules();
  vi.clearAllMocks();
  refreshHubChannel.mockResolvedValue(undefined);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  process.chdir(originalCwd);
});

describe("landing scheduler", () => {
  it("closes and unschedules a def-call when Discord returns 10008 (Unknown Message)", async () => {
    const store = await import("../def-calls");
    const scheduler = await import("../landing-scheduler");

    const landingAt = Math.floor(Date.now() / 1000) + 10;
    const { request } = store.addRequest(SCOPE, 12, -34, landingAt, "user-1", "Acc1");
    store.updateChannelInfo(SCOPE, request.id, "thread-1", "card-1");
    store.updateSummaryMessageId(SCOPE, request.id, "starter-1");

    updateDefCallCard.mockRejectedValueOnce(discordError(10008, "Unknown Message"));

    scheduler.loadAndScheduleLandings(CLIENT);
    expect(scheduler.isLandingScheduled(SCOPE, request.id)).toBe(true);

    await vi.advanceTimersByTimeAsync(10_000);

    const after = store.getRequestById(SCOPE, request.id)!;
    expect(after.closed).toBe(true);
    expect(after.landed).toBeUndefined();
    expect(store.getActiveRequests(SCOPE)).toHaveLength(0);
    expect(scheduler.isLandingScheduled(SCOPE, request.id)).toBe(false);
    expect(console.error).not.toHaveBeenCalled();

    // Reloading the scheduler must not schedule or retry the closed call
    scheduler.loadAndScheduleLandings(CLIENT);
    expect(scheduler.isLandingScheduled(SCOPE, request.id)).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(updateDefCallCard).toHaveBeenCalledTimes(1);
    expect(updateDefCallCard).toHaveBeenCalledWith(
      CLIENT,
      SCOPE,
      expect.objectContaining({ id: request.id, landed: true }),
      { throwOnMissing: true },
    );
  });

  it("closes and unschedules a def-call when Discord returns 10003 (Unknown Channel)", async () => {
    const store = await import("../def-calls");
    const scheduler = await import("../landing-scheduler");

    const landingAt = Math.floor(Date.now() / 1000) - 60;
    const { request } = store.addRequest(SCOPE, 1, 2, landingAt, "user-1", "Acc1");
    store.updateChannelInfo(SCOPE, request.id, "deleted-thread", "card-1");

    updateDefCallCard.mockRejectedValueOnce(discordError(10003, "Unknown Channel"));

    scheduler.loadAndScheduleLandings(CLIENT);
    await vi.advanceTimersByTimeAsync(0);

    const after = store.getRequestById(SCOPE, request.id)!;
    expect(after.closed).toBe(true);
    expect(after.landed).toBeUndefined();
    expect(scheduler.isLandingScheduled(SCOPE, request.id)).toBe(false);
    expect(console.error).not.toHaveBeenCalled();

    scheduler.loadAndScheduleLandings(CLIENT);
    expect(scheduler.isLandingScheduled(SCOPE, request.id)).toBe(false);
  });

  it("logs and keeps retry behaviour for other errors", async () => {
    const store = await import("../def-calls");
    const scheduler = await import("../landing-scheduler");

    const landingAt = Math.floor(Date.now() / 1000) - 60;
    const { request } = store.addRequest(SCOPE, 5, 6, landingAt, "user-1", "Acc1");
    store.updateChannelInfo(SCOPE, request.id, "thread-1", "card-1");

    const transient = discordError(50001, "Missing Access");
    updateDefCallCard.mockRejectedValueOnce(transient).mockResolvedValueOnce(undefined);

    scheduler.loadAndScheduleLandings(CLIENT);
    await vi.advanceTimersByTimeAsync(0);

    const afterFailure = store.getRequestById(SCOPE, request.id)!;
    expect(afterFailure.closed).toBe(false);
    expect(afterFailure.landed).toBeUndefined();
    expect(console.error).toHaveBeenCalledWith("[LandingScheduler] Failed to mark landed:", transient);

    // Next load retries the unlanded call and marks it landed on success
    scheduler.loadAndScheduleLandings(CLIENT);
    expect(scheduler.isLandingScheduled(SCOPE, request.id)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);

    const afterRetry = store.getRequestById(SCOPE, request.id)!;
    expect(afterRetry.closed).toBe(false);
    expect(afterRetry.landed).toBe(true);
    expect(updateDefCallCard).toHaveBeenCalledTimes(2);
    expect(refreshHubChannel).toHaveBeenCalledTimes(1);
  });

  it("marks landed and refreshes the hub when card update succeeds", async () => {
    const store = await import("../def-calls");
    const scheduler = await import("../landing-scheduler");

    const landingAt = Math.floor(Date.now() / 1000) + 5;
    const { request } = store.addRequest(SCOPE, 7, 8, landingAt, "user-1", "Acc1");
    updateDefCallCard.mockResolvedValueOnce(undefined);

    scheduler.scheduleLanding(CLIENT, SCOPE, request);
    expect(scheduler.isLandingScheduled(SCOPE, request.id)).toBe(true);

    await vi.advanceTimersByTimeAsync(5_000);

    const after = store.getRequestById(SCOPE, request.id)!;
    expect(after.closed).toBe(false);
    expect(after.landed).toBe(true);
    expect(scheduler.isLandingScheduled(SCOPE, request.id)).toBe(false);
    expect(refreshHubChannel).toHaveBeenCalledTimes(1);
    expect(console.error).not.toHaveBeenCalled();
  });
});
