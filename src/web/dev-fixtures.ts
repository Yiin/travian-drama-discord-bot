import { ChannelType, PermissionFlagsBits } from "discord.js";
import { addConfed, getGuildConfig, getScopeConfig, setConfedSetting, setPermissionRoles, setServerKey } from "../config/guild-config";
import { BOT_OWNER_IDS } from "../config/owners";
import { addRequest as addDefCall, reportTroopsSent as reportDefCallTroops } from "../services/def-calls";
import { addRequest as addStackRequest, getGuildDefenseData, reportTroopsSent as reportStackTroops } from "../services/defense-requests";
import { addSitter, setAccount } from "../services/player-accounts";
import { addPushRequest, reportResourcesSent } from "../services/push-requests";
import { addScoutRequest } from "../services/scout-requests";
import { FakeMemberDirectory } from "./directory";
import { createFakeClient } from "./fake-discord";

/**
 * One seeded world for tests and `npm run web:dev`: a set-up guild with a
 * hidden confed, a second guild, and one member per permission case.
 */
export const DEV = {
  guild: "100000000000000001",
  otherGuild: "100000000000000002",
  roles: { request: "200000000000000001", manage: "200000000000000002" },
  channels: {
    defense: "300000000000000001",
    defCalls: "300000000000000002",
    push: "300000000000000003",
    scout: "300000000000000004",
    confedCategory: "300000000000000010",
    confedDefense: "300000000000000011",
  },
  users: {
    plain: "400000000000000001",
    requester: "400000000000000002",
    manager: "400000000000000003",
    admin: "400000000000000004",
    owner: "400000000000000005",
    manageChannels: "400000000000000006",
    manageGuild: "400000000000000007",
    botOwner: BOT_OWNER_IDS[0],
  },
} as const;

export function createDevClient() {
  const c = DEV.channels;
  return createFakeClient([
    {
      id: DEV.guild,
      name: "Drama Dev",
      ownerId: DEV.users.owner,
      roles: [
        { id: DEV.roles.request, name: "Requesters", color: 0x3498db },
        { id: DEV.roles.manage, name: "Officers", color: 0xe67e22 },
      ],
      channels: [
        { id: c.defense, name: "stack" },
        { id: c.defCalls, name: "def-calls" },
        { id: c.push, name: "push" },
        { id: c.scout, name: "scout" },
        { id: c.confedCategory, name: "BBCTM", type: ChannelType.GuildCategory },
        { id: c.confedDefense, name: "bbctm-stack", parentId: c.confedCategory },
      ],
    },
    { id: DEV.otherGuild, name: "Other Server", ownerId: DEV.users.admin },
  ]);
}

/** Members of the dev guild. The plain member cannot see the confed category. */
export function createDevDirectory(): FakeMemberDirectory {
  const u = DEV.users;
  const hidden = [DEV.channels.confedCategory];
  return new FakeMemberDirectory()
    .add(DEV.guild, { userId: u.plain, username: "plain", hiddenChannels: hidden })
    .add(DEV.guild, { userId: u.requester, username: "requester", roleIds: [DEV.roles.request] })
    .add(DEV.guild, { userId: u.manager, username: "manager", roleIds: [DEV.roles.request, DEV.roles.manage] })
    .add(DEV.guild, { userId: u.admin, username: "admin", permissions: PermissionFlagsBits.Administrator })
    .add(DEV.guild, { userId: u.owner, username: "owner", owner: true })
    .add(DEV.guild, { userId: u.manageChannels, username: "channels", permissions: PermissionFlagsBits.ManageChannels })
    .add(DEV.guild, { userId: u.manageGuild, username: "guildmod", permissions: PermissionFlagsBits.ManageGuild })
    .add(DEV.guild, { userId: u.botOwner, username: "botowner", hiddenChannels: hidden })
    .add(DEV.otherGuild, { userId: u.admin, username: "admin", owner: true });
}

/** Sets up the dev guild once: server key, the four main channels, a confed and both permission lists. */
export function seedDevData(): void {
  if (getGuildConfig(DEV.guild).serverKey) return;
  const c = DEV.channels;
  const main = { guildId: DEV.guild };
  setServerKey(DEV.guild, "ts31.x3.europe");
  setConfedSetting(main, "defenseChannelId", c.defense);
  setConfedSetting(main, "defCallsChannelId", c.defCalls);
  setConfedSetting(main, "pushChannelId", c.push);
  setConfedSetting(main, "scoutChannelId", c.scout);
  const confed = addConfed(DEV.guild, "BBCTM", c.confedCategory);
  setConfedSetting({ guildId: DEV.guild, confedId: confed.id }, "defenseChannelId", c.confedDefense);
  setPermissionRoles(DEV.guild, "request", [DEV.roles.request]);
  setPermissionRoles(DEV.guild, "manage", [DEV.roles.manage]);
}

/**
 * Sample open requests for `npm run web:dev`, so the pages show real counts.
 * Writes the stores directly: the actions need a map download, which dev runs
 * may not reach. Only seeds an empty main confed. Tests build their own worlds.
 */
export function seedDevRequests(): void {
  const main = { guildId: DEV.guild };
  if (getGuildDefenseData(main).requests.length > 0) return;
  const u = DEV.users;
  setAccount(DEV.guild, u.requester, "Kestrel");
  setAccount(DEV.guild, u.manager, "Ivy");
  setAccount(DEV.guild, u.admin, "Bram");
  addSitter(DEV.guild, u.manager, ["Kestrel"]);
  addStackRequest(main, 12, -34, 20000, "anti cav", u.requester);
  addStackRequest(main, -3, 57, 12000, "", u.manager);
  addStackRequest(main, 88, 2, 8000, "", u.admin);
  reportStackTroops(main, 1, u.manager, 14600);
  reportStackTroops(main, 2, u.admin, 3100);
  const minute = 60_000;
  addDefCall(main, 14, -30, Date.now() + 42 * minute, u.manager, "Ivy", "WW hammer", 30000);
  addDefCall(main, -5, 60, Date.now() + 4 * minute, u.admin, "Bram");
  reportDefCallTroops(main, 1, "Kestrel", 18250);
  addPushRequest(main, 2, 2, 2_000_000, u.requester, "Kestrel");
  reportResourcesSent(main, 1, "Bram", 1_250_000);
  addScoutRequest(main, { channelId: DEV.channels.scout, x: 101, y: -88, note: "Check for catas", requesterId: u.requester });
}
