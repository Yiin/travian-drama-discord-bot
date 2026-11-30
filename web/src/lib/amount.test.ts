import { describe, expect, it } from "vitest";
import { parseAmount } from "./amount";

describe("parseAmount", () => {
  it("reads plain and grouped numbers", () => {
    expect(parseAmount("1200")).toBe(1200);
    expect(parseAmount("1,200")).toBe(1200);
    expect(parseAmount("1.200.000")).toBe(1_200_000);
    expect(parseAmount(" 12 000 ")).toBe(12_000);
    expect(parseAmount("0")).toBe(0);
  });

  it("reads k and M shorthands", () => {
    expect(parseAmount("500k")).toBe(500_000);
    expect(parseAmount("1.2k")).toBe(1_200);
    expect(parseAmount("1,5M")).toBe(1_500_000);
    expect(parseAmount("2m")).toBe(2_000_000);
  });

  it("rejects text that is not an amount", () => {
    for (const bad of ["", "abc", "-5", "1.2", "12,34", "1k5", "0k", "1e6"]) expect(parseAmount(bad)).toBeNull();
  });
});
