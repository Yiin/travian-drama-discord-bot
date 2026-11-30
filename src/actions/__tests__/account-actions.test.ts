import { beforeEach, describe, expect, it, vi } from "vitest";
import { TextChannel } from "discord.js";
import { configAdmins, GUILD, makeContext, notConfigAdmins } from "./gate-helpers";

vi.mock("../../db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../db")>()),
  transaction: <T>(fn: () => T) => fn(),
}));
vi.mock("../../services/player-accounts", () => {
  const links = new Map<string, string>();
  const notPlaying = new Set<string>();
  const sitting = new Set<string>();
  return {
    links,
    notPlaying,
    sitting,
    getAccountForUser: (_g: string, userId: string) => links.get(userId) ?? null,
    setAccount: vi.fn((_g: string, userId: string, name: string) => links.set(userId, name)),
    deleteAccount: vi.fn((_g: string, userId: string) => links.delete(userId)),
    renameAccount: vi.fn((_g: string, oldName: string) => [...links.values()].includes(oldName)),
    isNotPlaying: (_g: string, userId: string) => notPlaying.has(userId),
    markNotPlaying: vi.fn((_g: string, userId: string) => notPlaying.add(userId)),
    addSitter: vi.fn((_g: string, _u: string, names: string[]) => {
      const added = names.filter((n) => !sitting.has(n));
      added.forEach((n) => sitting.add(n));
      return added;
    }),
    removeSitter: vi.fn((_g: string, _u: string, names: string[]) => names.filter((n) => sitting.delete(n))),
  };
});
vi.mock("../../services/push-requests", () => ({ renameAccountInPushRequests: vi.fn().mockReturnValue(2) }));
vi.mock("../../services/push-stats", () => ({ renameAccountInPushStats: vi.fn().mockReturnValue(0) }));
vi.mock("../../services/account-reminder-message", () => ({ postAccountReminder: vi.fn() }));
vi.mock("../../config/scope", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../config/scope")>()),
  guildScopes: (guildId: string) => [{ guildId }, { guildId, confedId: "c2" }],
}));

import * as accounts from "../../services/player-accounts";
import { renameAccountInPushRequests } from "../../services/push-requests";
import { postAccountReminder } from "../../services/account-reminder-message";
import {
  executeAccountLinkAction,
  executeAccountNotPlayingAction,
  executeAccountRenameAction,
  executeAccountReminderPostAction,
  executeAccountUnlinkAction,
  executeSitterAddAction,
  executeSitterRemoveAction,
} from "../account.action";

const state = accounts as unknown as { links: Map<string, string>; notPlaying: Set<string>; sitting: Set<string> };

beforeEach(() => {
  state.links.clear();
  state.notPlaying.clear();
  state.sitting.clear();
  vi.clearAllMocks();
});

describe("link and unlink", () => {
  it("links the actor, then reports the change and the no-op", () => {
    const context = makeContext();
    expect(executeAccountLinkAction(context, { name: " John " })).toMatchObject({
      success: true, confirmText: "✅ You are now linked to **John**.", previousName: null, name: "John",
    });
    expect(executeAccountLinkAction(context, { name: "Jim" })).toMatchObject({
      confirmText: "✅ You are now linked to **Jim** (was **John**).",
    });
    expect(executeAccountLinkAction(context, { name: "Jim" })).toMatchObject({
      confirmText: "✅ You are already linked to **Jim**.",
    });
    expect(executeAccountLinkAction(context, { name: "   " })).toEqual({ success: false, error: "⚠️ **Enter a valid in-game name.**" });
  });

  it("lets any member link and unlink another member, as on Discord", () => {
    const context = makeContext();
    expect(executeAccountLinkAction(context, { name: "Ann", userId: "u2" })).toMatchObject({
      confirmText: "✅ <@u2> is now linked to **Ann**.",
    });
    expect(executeAccountUnlinkAction(context, { userId: "u2" })).toEqual({
      success: true, confirmText: "✅ Unlinked **Ann** from <@u2>.",
    });
    expect(executeAccountUnlinkAction(context, {})).toEqual({
      success: false, error: "⚠️ **You have no linked in-game account.**",
    });
  });
});

describe("executeAccountRenameAction", () => {
  for (const [name, overrides] of Object.entries(notConfigAdmins)) {
    it(`refuses ${name}`, () => {
      expect(executeAccountRenameAction(makeContext(overrides), { oldName: "A", newName: "B" })).toEqual({
        success: false, error: "⚠️ **Only administrators can do this.**",
      });
      expect(accounts.renameAccount).not.toHaveBeenCalled();
    });
  }
  for (const [name, overrides] of Object.entries(configAdmins)) {
    it(`renames in every confed for ${name}`, () => {
      state.links.set("u2", "A");
      const result = executeAccountRenameAction(makeContext(overrides), { oldName: "A", newName: "B" });
      expect(result).toEqual({
        success: true,
        confirmText: "✅ Renamed **A** → **B**.\n• Player link updated\n• 4 push request reference(s) updated",
      });
      expect(renameAccountInPushRequests).toHaveBeenCalledTimes(2);
    });
  }
  it("checks the names", () => {
    const admin = makeContext(configAdmins.Administrator);
    expect(executeAccountRenameAction(admin, { oldName: "A", newName: "A" })).toMatchObject({ success: false });
    expect(executeAccountRenameAction(admin, { oldName: " ", newName: "A" })).toMatchObject({ success: false });
  });
});

describe("executeAccountNotPlayingAction", () => {
  it("marks once", () => {
    expect(executeAccountNotPlayingAction(makeContext())).toMatchObject({ success: true });
    expect(executeAccountNotPlayingAction(makeContext())).toMatchObject({
      success: false, error: expect.stringMatching(/^You are already marked as not playing\./),
    });
  });
});

describe("executeAccountReminderPostAction", () => {
  const channel = Object.assign(Object.create(TextChannel.prototype), { id: "c1", guildId: GUILD });
  const client = { channels: { fetch: vi.fn(async (id: string) => (id === "c1" ? channel : null)) } };

  for (const [name, overrides] of Object.entries(notConfigAdmins)) {
    it(`refuses ${name}`, async () => {
      const result = await executeAccountReminderPostAction(makeContext({ ...overrides, client: client as never }), { channelId: "c1" });
      expect(result).toMatchObject({ success: false });
      expect(postAccountReminder).not.toHaveBeenCalled();
    });
  }
  for (const [name, overrides] of Object.entries(configAdmins)) {
    it(`posts for ${name}`, async () => {
      const result = await executeAccountReminderPostAction(makeContext({ ...overrides, client: client as never }), { channelId: "c1" });
      expect(result).toEqual({ success: true, channelId: "c1", confirmText: "✅ Account-link reminder posted in <#c1>." });
      expect(postAccountReminder).toHaveBeenCalledWith(client, GUILD, channel);
    });
  }
  it("refuses a channel that is not a text channel of this server", async () => {
    const admin = makeContext({ ...configAdmins.Administrator, client: client as never });
    expect(await executeAccountReminderPostAction(admin, { channelId: "nope" })).toEqual({
      success: false, error: "⚠️ **Run this in a text channel.**",
    });
  });
});

describe("sitters", () => {
  it("adds and removes with the old texts", () => {
    const context = makeContext();
    expect(executeSitterAddAction(context, { names: ["A", " B "] })).toEqual({
      success: true, confirmText: "You are now a sitter for: **A**, **B**",
    });
    expect(executeSitterAddAction(context, { names: ["B", "C"] })).toEqual({
      success: true, confirmText: "Added as sitter for: **C**\nAlready sitting: **B**",
    });
    expect(executeSitterRemoveAction(context, { names: ["A", "D"] })).toEqual({
      success: true, confirmText: "Removed as sitter for: **A**\nWasn't sitting: **D**",
    });
    expect(executeSitterRemoveAction(context, { names: [] })).toEqual({
      success: false, error: "⚠️ **Enter at least one player name.**",
    });
  });
});
