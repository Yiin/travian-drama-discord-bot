import { PermissionFlagsBits } from "discord.js";
import type { GuildConfig } from "../../config/guild-config";
import { BOT_OWNER_IDS } from "../../config/owners";
import type { ActionContext } from "../types";

export const GUILD = "g1";
export const SCOPE = { guildId: GUILD };
export const MANAGER_ROLE = "r-manager";
export const restricted: GuildConfig = { permissions: { request: ["r-caller"], manage: [MANAGER_ROLE] } };

/** A Discord context for a plain member; override any field. */
export function makeContext(overrides: Partial<ActionContext> = {}): ActionContext {
  return {
    guildId: GUILD,
    scope: SCOPE,
    config: { serverKey: "ts1.x1.europe" },
    client: {} as ActionContext["client"],
    userId: "u1",
    roleIds: [GUILD],
    isAdministrator: false,
    memberPermissions: 0n,
    surface: "discord",
    ...overrides,
  };
}

/** Contexts for the config-admin gate: who must pass and who must not. */
export const configAdmins: Record<string, Partial<ActionContext>> = {
  Administrator: { isAdministrator: true, memberPermissions: PermissionFlagsBits.Administrator },
  "Manage Channels": { memberPermissions: PermissionFlagsBits.ManageChannels },
  "bot owner": { userId: BOT_OWNER_IDS[0], isAdministrator: true },
};
export const notConfigAdmins: Record<string, Partial<ActionContext>> = {
  "plain member": {},
  "manage role": { roleIds: [GUILD, MANAGER_ROLE], config: restricted },
  "Manage Guild": { memberPermissions: PermissionFlagsBits.ManageGuild },
};
