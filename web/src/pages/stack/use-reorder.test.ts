import { describe, expect, it } from "vitest";
import { parseCoordsText } from "@/components/request-kit";
import { reorder } from "./use-reorder";

describe("reorder", () => {
  it("moves a row up, down, and clamps to the ends", () => {
    expect(reorder([1, 2, 3, 4], 3, 0)).toEqual([3, 1, 2, 4]);
    expect(reorder([1, 2, 3, 4], 1, 2)).toEqual([2, 3, 1, 4]);
    expect(reorder([1, 2, 3, 4], 2, 99)).toEqual([1, 3, 4, 2]);
    expect(reorder([1, 2, 3, 4], 4, -1)).toEqual([4, 1, 2, 3]);
  });
});

describe("parseCoordsText", () => {
  it("reads typed and pasted coordinates", () => {
    expect(parseCoordsText("12|-34")).toEqual({ x: 12, y: -34 });
    expect(parseCoordsText(" (12 | -34) ")).toEqual({ x: 12, y: -34 });
    expect(parseCoordsText("12,-34")).toEqual({ x: 12, y: -34 });
    // Travian copies coordinates with direction marks and a real minus sign.
    expect(parseCoordsText("(\u202d12\u202c|\u202d\u2212\u202d34\u202c\u202c)")).toEqual({ x: 12, y: -34 });
  });

  it("rejects other text", () => {
    expect(parseCoordsText("12")).toBeNull();
    expect(parseCoordsText("abc|def")).toBeNull();
    expect(parseCoordsText("1234|5")).toBeNull();
  });
});
