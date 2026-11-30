import { describe, expect, it } from "vitest";
import { getActionDescription, type Action, type ActionType } from "../action-history";

const action = (type: ActionType, data: Action["data"]): Action => ({
  id: 1,
  type,
  userId: "u1",
  timestamp: 0,
  coords: { x: 10, y: 20 },
  requestId: 1,
  data,
  undone: false,
});

describe("getActionDescription", () => {
  it("formats every troop count with thousands separators", () => {
    expect(getActionDescription(action("TROOPS_SENT", { troops: 1200 }))).toBe("Sent 1,200 troops to (10|20)");
    expect(getActionDescription(action("TROOPS_SENT", { troops: 1200, didComplete: true }))).toBe("Sent 1,200 troops to (10|20) (completed)");
    expect(getActionDescription(action("DEF_ADD", { troopsNeeded: 15000 }))).toBe("Created request (10|20) (15,000 troops)");
    expect(getActionDescription(action("DEF_UPDATE", { troopsNeeded: 2500 }))).toBe("Updated request (10|20) (2,500 troops)");
    expect(getActionDescription(action("DEF_CALL_TROOPS_SENT", { troops: 3500 }))).toBe("Sent 3,500 troops to (10|20)");
  });
});
