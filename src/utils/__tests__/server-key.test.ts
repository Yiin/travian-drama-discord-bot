import { describe, expect, it } from "vitest";
import { isValidServerKey, normalizeServerKey } from "../server-key";

describe("normalizeServerKey", () => {
  it("strips protocol, paths, query strings, and .travian.com suffix", () => {
    expect(normalizeServerKey("ts31.x3.europe")).toBe("ts31.x3.europe");
    expect(normalizeServerKey("  TS33.X3.INTERNATIONAL  ")).toBe("ts33.x3.international");
    expect(normalizeServerKey("https://ts33.x3.international.travian.com/")).toBe("ts33.x3.international");
    expect(normalizeServerKey("https://ts33.x3.international.travian.com/dorf1.php?newdid=12")).toBe(
      "ts33.x3.international"
    );
    expect(normalizeServerKey("http://ts50.x5.international.travian.com/map.sql#top")).toBe("ts50.x5.international");
  });

  it("normalizes single-label Travian domains like finals.travian.com", () => {
    expect(normalizeServerKey("finals")).toBe("finals");
    expect(normalizeServerKey("https://finals.travian.com")).toBe("finals");
    expect(normalizeServerKey("https://finals.travian.com/")).toBe("finals");
    expect(normalizeServerKey("https://finals.travian.com/karte.php?x=1&y=2")).toBe("finals");
    expect(normalizeServerKey("finals.travian.com")).toBe("finals");
    expect(normalizeServerKey("finals.travian")).toBe("finals");
  });
});

describe("isValidServerKey", () => {
  it("accepts multi-label and single-label Travian server keys", () => {
    expect(isValidServerKey("ts31.x3.europe")).toBe(true);
    expect(isValidServerKey("ts33.x3.international")).toBe(true);
    expect(isValidServerKey("rog.x2.asia")).toBe(true);
    expect(isValidServerKey("finals")).toBe(true);
    expect(isValidServerKey("ptr")).toBe(true);
    expect(isValidServerKey("pre-finals")).toBe(true);
  });

  it("rejects malformed or non-server keys", () => {
    expect(isValidServerKey("")).toBe(false);
    expect(isValidServerKey("www")).toBe(false);
    expect(isValidServerKey("travian")).toBe(false);
    expect(isValidServerKey("travian.com")).toBe(false);
    expect(isValidServerKey("example.com")).toBe(false);
    expect(isValidServerKey("foo..bar")).toBe(false);
    expect(isValidServerKey("-bad")).toBe(false);
    expect(isValidServerKey("bad-")).toBe(false);
    expect(isValidServerKey("bad key")).toBe(false);
    expect(isValidServerKey("a/b")).toBe(false);
  });
});
