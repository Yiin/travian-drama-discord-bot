import fs from "fs";
import { describe, expect, it } from "vitest";
import { HELP_JSON, helpJson } from "../build-help";

describe("web help reference", () => {
  it("matches the command registry (run `npm run web:help` to update)", () => {
    expect(fs.readFileSync(HELP_JSON, "utf-8")).toBe(helpJson());
  });
});
