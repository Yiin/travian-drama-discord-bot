import { ChannelType, PermissionFlagsBits } from "discord.js";
import { addConfed, getGuildConfig, setConfedSetting, setPermissionRoles, setServerKey } from "../config/guild-config";
import { BOT_OWNER_IDS } from "../config/owners";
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
