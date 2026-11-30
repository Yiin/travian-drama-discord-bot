import { describe, expect, it } from "vitest";
import { commandPage, pageHref, validateNewRequest } from "./pages";

describe("pageHref", () => {
  it("builds scoped, guild and site URLs", () => {
    expect(pageHref("home", "1", "main")).toBe("/g/1/main");
    expect(pageHref("stack", "1", "c2")).toBe("/g/1/c2/stack");
    expect(pageHref("accounts", "1", "c2")).toBe("/g/1/accounts");
    expect(pageHref("help", "1")).toBe("/help");
    expect(pageHref("stack")).toBe("/servers");
  });
});

describe("commandPage", () => {
  it("maps commands and subcommands to pages", () => {
    expect(commandPage("stack sent")).toBe("stack");
    expect(commandPage("push stats leaderboard")).toBe("push");
    expect(commandPage("sitter set")).toBe("accounts");
    expect(commandPage("unknown")).toBeUndefined();
  });
});

describe("validateNewRequest", () => {
  it("reads ?new=1 and ?new=true", () => {
    expect(validateNewRequest({ new: "1" })).toEqual({ new: true });
    expect(validateNewRequest({ new: true })).toEqual({ new: true });
    expect(validateNewRequest({ new: "0" })).toEqual({});
    expect(validateNewRequest({})).toEqual({});
  });
});
