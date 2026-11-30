import { Client, PermissionFlagsBits } from "discord.js";
import { getGuildConfig, getScopeConfig, GuildConfig } from "../config/guild-config";
import { isBotOwner } from "../config/owners";
import { Scope } from "../config/scope";
import { ActionContext } from "../actions/types";
import { checkCommandDefault, checkConfigAdmin, hasPermission } from "../actions/permissions";
import { DirectoryMember, MemberDirectory } from "./directory";

/** One confed as the web names it: `main` or the confed ID (`c2`). */
export interface VisibleConfed {
  id: string;
  name: string;
}

export const MAIN_CONFED = "main";

/** The main confed's configured channels. */
function mainChannels(config: GuildConfig): string[] {
  return [config.defenseChannelId, config.defCallsChannelId, config.pushChannelId, config.scoutChannelId].filter(
    (id): id is string => !!id
  );
}

/**
 * Confeds the member may open (design D7): a confed when they can see its
 * category, the main confed when they can see one of its channels. A main
 * confed with no channels yet has nothing to hide, so everyone sees it.
 */
export function visibleConfeds(member: DirectoryMember, config: GuildConfig): VisibleConfed[] {
  const out: VisibleConfed[] = [];
  const channels = mainChannels(config);
  if (channels.length === 0 || channels.some((id) => member.canView(id))) out.push({ id: MAIN_CONFED, name: "Main" });
  for (const confed of config.confeds ?? []) {
    if (member.canView(confed.categoryId)) out.push({ id: confed.id, name: confed.name });
  }
  return out;
}

/** The scope a URL confed names, or null when it is unknown or hidden from the member. */
export function resolveWebScope(member: DirectoryMember, confed: string): Scope | null {
  const config = getGuildConfig(member.guildId);
  if (!visibleConfeds(member, config).some((c) => c.id === confed)) return null;
  return confed === MAIN_CONFED ? { guildId: member.guildId } : { guildId: member.guildId, confedId: confed };
}

/** The same context `buildActionContext()` builds from an interaction, from a directory member. */
export function contextFromMember(client: Client, member: DirectoryMember, scope: Scope): ActionContext {
  return {
    guildId: scope.guildId,
    scope,
    config: getScopeConfig(scope),
    client,
    userId: member.userId,
    roleIds: member.roleIds,
    isAdministrator:
      isBotOwner(member.userId) || (member.permissions & PermissionFlagsBits.Administrator) === PermissionFlagsBits.Administrator,
    memberPermissions: member.permissions,
    surface: "web",
  };
}

/**
 * Context for a signed-in user in one guild and confed (design "Building the
 * context"). Null when the user is not a member, or the confed is unknown or
 * hidden; the route answers 404 for both.
 */
export async function buildWebActionContext(
  deps: { client: Client; directory: MemberDirectory },
  userId: string,
  guildId: string,
  confed: string
): Promise<ActionContext | null> {
  const member = await deps.directory.member(guildId, userId);
  if (!member) return null;
  const scope = resolveWebScope(member, confed);
  return scope ? contextFromMember(deps.client, member, scope) : null;
}

/** Permission hints for the UI (`GET S/me`). The server still checks every call. */
export function permissionHints(context: ActionContext) {
  return {
    canRequest: hasPermission(context, "request"),
    canManage: hasPermission(context, "manage"),
    isAdministrator: context.isAdministrator,
    isConfigAdmin: checkConfigAdmin(context) === null,
    canSetup: checkCommandDefault(context, "setup") === null,
  };
}
