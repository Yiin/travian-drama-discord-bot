import { describe, expect, it } from "vitest";
import { parseDiscordMarkdown, parseInline } from "./discord-markdown";

describe("parseInline", () => {
  it("parses an action error with bold and a command mention", () => {
    expect(parseInline("⚠️ **No such request.** Use </stack list:123> to see ids.")).toEqual([
      { type: "text", text: "⚠️ " },
      { type: "bold", children: [{ type: "text", text: "No such request." }] },
      { type: "text", text: " Use " },
      { type: "command", path: "stack list" },
      { type: "text", text: " to see ids." },
    ]);
  });

  it("reads a backtick command as a command, other code as code", () => {
    expect(parseInline("`/stack sent` or `12|34`")).toEqual([
      { type: "command", path: "stack sent" },
      { type: "text", text: " or " },
      { type: "code", text: "12|34" },
    ]);
  });

  it("parses mentions, timestamps and custom emoji", () => {
    expect(parseInline("<@1> <@!2> <@&3> <#4> <t:1700000000:R> <:def:55>")).toEqual([
      { type: "user", id: "1" },
      { type: "text", text: " " },
      { type: "user", id: "2" },
      { type: "text", text: " " },
      { type: "role", id: "3" },
      { type: "text", text: " " },
      { type: "channel", id: "4" },
      { type: "text", text: " " },
      { type: "timestamp", unix: 1700000000, style: "R" },
      { type: "text", text: " " },
      { type: "emoji", id: "55", name: "def", animated: false },
    ]);
  });

  it("nests formatting and parses masked links", () => {
    expect(parseInline("**bold *and italic***")).toEqual([
      { type: "bold", children: [{ type: "text", text: "bold " }, { type: "italic", children: [{ type: "text", text: "and italic" }] }] },
    ]);
    expect(parseInline("[Village](https://ts1.travian.com/karte.php?x=1&y=2)")).toEqual([
      { type: "link", url: "https://ts1.travian.com/karte.php?x=1&y=2", children: [{ type: "text", text: "Village" }] },
    ]);
  });

  it("keeps stray markers and snake_case words as text", () => {
    expect(parseInline("2 * 3 and some_name_here <nope>")).toEqual([{ type: "text", text: "2 * 3 and some_name_here <nope>" }]);
  });
});

describe("parseDiscordMarkdown", () => {
  it("splits lines and reads subtext and quotes", () => {
    expect(parseDiscordMarkdown("✅ Done.\n-# by <@1>\n> note").map((l) => l.kind)).toEqual(["text", "subtext", "quote"]);
  });
});
