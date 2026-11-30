import { describe, expect, it } from "vitest";
import { parseClock, serverToUtc, utcToServer, zoneOffsetMinutes } from "./clock";

const WINTER = Date.UTC(2026, 0, 15, 12);
const SUMMER = Date.UTC(2026, 6, 15, 12);

describe("reminder clock", () => {
  it("parses HH:MM and rejects other text", () => {
    expect(parseClock("08:30")).toBe(510);
    expect(parseClock("8:05")).toBe(485);
    expect(parseClock("24:00")).toBeNull();
    expect(parseClock("noon")).toBeNull();
  });

  it("reads the zone offset with daylight saving", () => {
    expect(zoneOffsetMinutes("Europe/Vilnius", WINTER)).toBe(120);
    expect(zoneOffsetMinutes("Europe/Vilnius", SUMMER)).toBe(180);
    expect(zoneOffsetMinutes("America/New_York", WINTER)).toBe(-300);
    expect(zoneOffsetMinutes(undefined, WINTER)).toBe(0);
  });

  it("converts both ways and wraps past midnight", () => {
    expect(serverToUtc("08:00", "Europe/Vilnius", WINTER)).toBe("06:00");
    expect(serverToUtc("01:00", "Europe/Vilnius", WINTER)).toBe("23:00");
    expect(utcToServer("23:00", "Europe/Vilnius", WINTER)).toBe("01:00");
    expect(serverToUtc("22:00", "America/New_York", WINTER)).toBe("03:00");
    expect(serverToUtc("bad", "UTC")).toBeNull();
  });
});
