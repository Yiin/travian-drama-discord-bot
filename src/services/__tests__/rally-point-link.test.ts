import { describe, expect, it } from "vitest";
import { getRallyPointLink, SCOUT_UNITS, SendType, TRIBES } from "../map-data";

describe("getRallyPointLink", () => {
  it("names the rally point by type: a slot id loses the target on many worlds", () => {
    expect(getRallyPointLink("ts7.x1.international", 56071, SendType.reinforce)).toBe(
      "https://ts7.x1.international.travian.com/build.php?gid=16&tt=2&eventType=5&targetMapId=56071",
    );
  });

  it("knows the scout of every playable tribe", () => {
    const playable = Object.keys(TRIBES).filter((tribe) => !["4", "5"].includes(tribe));
    expect(Object.keys(SCOUT_UNITS)).toEqual(playable);
  });
});
