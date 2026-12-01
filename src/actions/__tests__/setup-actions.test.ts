import { beforeEach, describe, expect, it, vi } from "vitest";
import { PermissionFlagsBits } from "discord.js";
import { configAdmins, makeContext, notConfigAdmins } from "./gate-helpers";

const configs = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));

vi.mock("../../config/guild-config", () => ({
  addConfed: vi.fn((_g, name, categoryId) => ({ id: "c2", name, categoryId })),
  getConfed: vi.fn(() => undefined),
  getGuildConfig: vi.fn(() => configs.current),
  getScopeConfig: vi.fn(() => configs.current),
  removeConfed: vi.fn(),
  setConfedSetting: vi.fn(),
  setServerKey: vi.fn(),
  setServerTimezone: vi.fn(),
}));
vi.mock("../../config/scope", () => ({
  categoryOf: vi.fn().mockResolvedValue(null),
  sameScope: () => true,
  scopeOfChannel: vi.fn().mockResolvedValue({ guildId: "g1" }),
}));
vi.mock("../../services/map-data", () => ({ updateMapData: vi.fn().mockResolvedValue(undefined) }));
vi.mock("../../services/worlds", () => ({ syncLobbyWorlds: vi.fn().mockResolvedValue([]) }));
vi.mock("../../services/defense-message", () => ({ updateGlobalMessage: vi.fn().mockResolvedValue(undefined) }));
vi.mock("../../services/def-calls-message", () => ({ refreshHubChannel: vi.fn().mockResolvedValue(undefined) }));

import { addConfed, removeConfed, setConfedSetting, setServerKey, setServerTimezone, getConfed } from "../../config/guild-config";
import { updateGlobalMessage } from "../../services/defense-message";
import {
  executeConfedAddAction,
  executeConfedRemoveAction,
  executePingAdminAction,
  executeSetupChannelAction,
  executeSetupFinishAction,
  executeSetupScoutRoleAction,
  executeSetupServerAction,
  executeSetupTimezoneAction,
  resetAdminPingsForTests,
} from "../setup.action";

beforeEach(() => {
  vi.clearAllMocks();
  configs.current = { serverKey: "ts1.x1.europe", defenseChannelId: "ch-stack", scoutRoleId: "r-scout" };
});

const DENIED = { success: false, error: "⚠️ **Only administrators can do this.**" };
type Ctx = ReturnType<typeof makeContext>;

const cases = [
  ["executeSetupServerAction", (c: Ctx) => executeSetupServerAction(c, { key: "ts5.x1.europe" }), setServerKey,
    "✅ Travian server set to `ts5.x1.europe`. Map data downloaded."],
  ["executeSetupTimezoneAction", (c: Ctx) => executeSetupTimezoneAction(c, { value: "Europe/Vilnius" }), setServerTimezone,
    "✅ Timezone set to `Europe/Vilnius`. Typed times are read as local time there."],
  ["executeSetupChannelAction", (c: Ctx) => executeSetupChannelAction(c, { kind: "scout", channelId: "ch-9" }), setConfedSetting,
    "✅ Scouting now go to <#ch-9>."],
  ["executeSetupScoutRoleAction", (c: Ctx) => executeSetupScoutRoleAction(c, { roleId: "r-9" }), setConfedSetting,
    "✅ Scout requests now mention <@&r-9>."],
  ["executeConfedAddAction", (c: Ctx) => executeConfedAddAction(c, { name: "BBCTM", categoryId: "cat-1" }), addConfed,
    "✅ Confed **BBCTM** added. Commands in <#cat-1> now use its own channels. Pick them below."],
  ["executeSetupFinishAction", (c: Ctx) => executeSetupFinishAction(c), updateGlobalMessage,
    "✅ Setup complete. The panels are posted in the channels you set."],
] as const;

describe.each(cases)("%s", (_name, run, mutator, confirmText) => {
  for (const [name, overrides] of Object.entries(configAdmins)) {
    it(`allows ${name}`, async () => {
      const result = await run(makeContext(overrides));
      expect(result).toMatchObject({ success: true, confirmText });
      expect(mutator).toHaveBeenCalled();
    });
  }
  for (const [name, overrides] of Object.entries(notConfigAdmins)) {
    it(`refuses ${name} and changes nothing`, async () => {
      expect(await run(makeContext(overrides))).toEqual(DENIED);
      expect(mutator).not.toHaveBeenCalled();
    });
  }
  it("needs Manage Guild on the web as well", async () => {
    const web = { surface: "web" as const };
    expect(await run(makeContext({ ...web, memberPermissions: PermissionFlagsBits.ManageChannels }))).toEqual(DENIED);
    const both = PermissionFlagsBits.ManageChannels | PermissionFlagsBits.ManageGuild;
    expect((await run(makeContext({ ...web, memberPermissions: both }))).success).toBe(true);
  });
});

const admin = () => makeContext(configAdmins.Administrator);

describe("setup action rules", () => {
  it("removes a confed and keeps its data", () => {
    vi.mocked(getConfed).mockReturnValueOnce({ id: "c2", name: "BBCTM", categoryId: "cat-1" });
    expect(executeConfedRemoveAction(admin(), { confedId: "c2" }).success).toBe(true);
    expect(removeConfed).toHaveBeenCalledWith("g1", "c2");
    expect(executeConfedRemoveAction(makeContext(), { confedId: "c2" })).toEqual(DENIED);
  });

  it("refuses to clear a scout role that is not set", () => {
    configs.current = {};
    expect(executeSetupScoutRoleAction(admin(), { roleId: null })).toEqual({
      success: false,
      error: "⚠️ **No scout role is set.** Pick one with the role option.",
    });
    expect(setConfedSetting).not.toHaveBeenCalled();
  });

  it("refuses to finish before the server and one channel are set", async () => {
    configs.current = { serverKey: "ts1.x1.europe" };
    expect(await executeSetupFinishAction(admin())).toEqual({
      success: false,
      error: "⚠️ **Set the server and at least one channel first.**",
    });
    expect(updateGlobalMessage).not.toHaveBeenCalled();
  });

  it("refuses a bad server key without saving", async () => {
    expect((await executeSetupServerAction(admin(), { key: "not a key!" })).success).toBe(false);
    expect(setServerKey).not.toHaveBeenCalled();
  });
});

describe("executePingAdminAction", () => {
  beforeEach(() => resetAdminPingsForTests());

  it("lets any member post one note per 10 minutes", async () => {
    const send = vi.fn();
    const client = { channels: { fetch: vi.fn().mockResolvedValue({ isSendable: () => true, send }) } };
    const context = makeContext({ client: client as never });
    expect(await executePingAdminAction(context, { channelId: "ch-1" })).toEqual({
      success: true,
      confirmText: "✅ Posted a note for the admins in this channel.",
    });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ allowedMentions: { users: ["u1"] } }));
    expect(await executePingAdminAction(context, { channelId: "ch-1" })).toEqual({
      success: true,
      confirmText: "✅ An admin was already pinged in the last 10 minutes. Give them a moment.",
    });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
