import { describe, expect, it } from "vitest";
import { dailyTotals, dayKey, weekTotal } from "./daily";

describe("dayKey", () => {
  it("uses the server zone, not UTC", () => {
    // 22:30 UTC on 1 Dec is already 2 Dec in Vilnius (UTC+2).
    const at = Date.UTC(2026, 11, 1, 22, 30);
    expect(dayKey(at, "UTC")).toBe("2026-12-01");
    expect(dayKey(at, "Europe/Vilnius")).toBe("2026-12-02");
  });
});

describe("dailyTotals", () => {
  it("sums per day and fills empty days with zero", () => {
    const rows = [
      { timestamp: Date.UTC(2026, 10, 1, 10), troops: 100 },
      { timestamp: Date.UTC(2026, 10, 1, 12), troops: 50 },
      { timestamp: Date.UTC(2026, 10, 3, 9), troops: -20 },
    ];
    expect(dailyTotals(rows, "UTC")).toEqual([
      { at: Date.UTC(2026, 10, 1), value: 150 },
      { at: Date.UTC(2026, 10, 2), value: 0 },
      { at: Date.UTC(2026, 10, 3), value: -20 },
    ]);
  });

  it("keeps only the last maxDays days", () => {
    const rows = [
      { timestamp: Date.UTC(2026, 0, 1), troops: 1 },
      { timestamp: Date.UTC(2026, 0, 10), troops: 2 },
    ];
    const points = dailyTotals(rows, "UTC", 3);
    expect(points.map((p) => p.value)).toEqual([0, 0, 2]);
  });

  it("returns nothing for no rows", () => {
    expect(dailyTotals([], "UTC")).toEqual([]);
  });
});

describe("weekTotal", () => {
  it("sums the 7 days that end at the given time", () => {
    const end = Date.UTC(2026, 5, 30, 12);
    const rows = [
      { timestamp: end, troops: 10 },
      { timestamp: end - 6 * 86_400_000, troops: 20 },
      { timestamp: end - 7 * 86_400_000, troops: 40 },
      { timestamp: end + 1, troops: 80 },
    ];
    expect(weekTotal(rows, end)).toBe(30);
  });
});
