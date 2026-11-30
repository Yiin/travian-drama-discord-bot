import { describe, expect, it } from "vitest";
import { formatCountdown, formatDuration, formatInZone, formatRelative } from "./time";

describe("formatDuration", () => {
  it("shows the two largest units", () => {
    expect(formatDuration(12_000)).toBe("12s");
    expect(formatDuration(249_000)).toBe("4m 09s");
    expect(formatDuration(7_500_000)).toBe("2h 05m");
    expect(formatDuration(3 * 86_400_000 + 4 * 3_600_000)).toBe("3d 4h");
  });
});

describe("formatCountdown", () => {
  it("says in or ago", () => {
    expect(formatCountdown(70_000, 0)).toBe("in 1m 10s");
    expect(formatCountdown(0, 70_000)).toBe("1m 10s ago");
  });
});

describe("formatRelative", () => {
  it("rounds to minutes, hours or days", () => {
    expect(formatRelative(0, 10_000)).toBe("just now");
    expect(formatRelative(0, 300_000)).toBe("5 minutes ago");
    expect(formatRelative(0, 86_400_000)).toBe("yesterday");
  });
});

describe("formatInZone", () => {
  it("uses the given zone and survives a bad one", () => {
    const at = Date.UTC(2026, 10, 30, 19, 5);
    expect(formatInZone(at, "Europe/Vilnius", "time")).toBe("21:05");
    expect(formatInZone(at, "UTC", "time")).toBe("19:05");
    expect(formatInZone(at, "Not/AZone", "time")).toMatch(/^\d\d:\d\d$/);
  });
});
