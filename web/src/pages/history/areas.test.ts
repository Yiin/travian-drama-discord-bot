import { describe, expect, it } from "vitest";
import { areaOf } from "./areas";

describe("areaOf", () => {
  it("sorts every action type into its feature", () => {
    expect(areaOf("DEF_CALL_TROOPS_SENT")).toBe("def-call");
    expect(areaOf("DEF_ADD")).toBe("stack");
    expect(areaOf("TROOPS_SENT")).toBe("stack");
    expect(areaOf("REQUEST_MOVED")).toBe("stack");
    expect(areaOf("PUSH_CONTRIBUTION_TRANSFER")).toBe("push");
    expect(areaOf("SCOUT_REQUEST_ADD")).toBe("scout");
    expect(areaOf("STATS_ADJUST")).toBe("stats");
  });
});
