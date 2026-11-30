import { describe, expect, it } from "vitest";
import { matchesKey } from "./live";

describe("matchesKey", () => {
  it("matches the same scoped key", () => {
    expect(matchesKey(["stack", "1", "main"], ["stack", "1", "main"])).toBe(true);
  });
  it("does not cross confeds or guilds", () => {
    expect(matchesKey(["stack", "1", "c2"], ["stack", "1", "main"])).toBe(false);
    expect(matchesKey(["stack", "2", "main"], ["stack", "1", "main"])).toBe(false);
  });
  it("treats the shorter key as a prefix either way", () => {
    expect(matchesKey(["guilds"], ["guilds", "1"])).toBe(true);
    expect(matchesKey(["me", "1", "main"], ["me", "1"])).toBe(true);
    expect(matchesKey(["reminders", "1"], ["reminders"])).toBe(true);
  });
  it("refreshes the overview on activity and history", () => {
    expect(matchesKey(["overview", "1", "main"], ["activity", "1", "main"])).toBe(true);
    expect(matchesKey(["overview", "1", "main"], ["history", "1", "main"])).toBe(true);
    expect(matchesKey(["stack", "1", "main"], ["history", "1", "main"])).toBe(false);
  });
});
