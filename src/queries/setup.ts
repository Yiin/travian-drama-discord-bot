import { ChannelType, Client, Guild } from "discord.js";
import {
  ConfedSettings,
  getAllConfiguredServers,
  getGuildConfig,
  getScopeConfig,
  Permission,
} from "../config/guild-config";
import { buildPermissionSummary, PERMISSION_LABEL, permissionRoles } from "../actions/permissions";
import { CHANNEL_FIELD, setupStatus, SetupStatus } from "../actions/setup.action";
import { ChannelKind, errors } from "../actions/messages";
import { getUnreachableSince } from "../services/map-status";

export interface ChannelOption {
  id: string;
  name: string;
  parentId: string | null;
}

export interface CategoryOption {
  id: string;
  name: string;
  takenByConfedId: string | null;
}

export interface RoleOption {
  id: string;
  name: string;
  color: string;
  position: number;
}

export interface ScopeSetupView {
  id: string;
  name: string;
  categoryId: string | null;
  categoryName: string | null;
  channels: Record<ChannelKind, string | null>;
  scoutRoleId: string | null;
  status: SetupStatus;
  pickableChannels: ChannelOption[];
}

export interface SetupQueryResult {
  serverKey: string | null;
  serverTimezone: string | null;
  /** UTC date (`YYYY-MM-DD`) the game world started failing map downloads, or null when healthy/unknown. */
  unreachableSince: string | null;
  /** Same warning text the Discord setup panel shows when the game world is unreachable. */
  unreachableWarning: string | null;
  knownServers: string[];
  accountReminderChannelId: string | null;
  main: ScopeSetupView;
  confeds: ScopeSetupView[];
  textChannels: ChannelOption[];
  categories: CategoryOption[];
  roles: RoleOption[];
  permissions: {
    request: string[];
    manage: string[];
    summary: string;
  };
}

export interface PermissionsQueryResult {
  request: string[];
  manage: string[];
  requestRoles: RoleOption[];
  manageRoles: RoleOption[];
  summary: string;
  labels: Record<Permission, string>;
}

function channelPosition(channel: unknown): number {
  if (channel && typeof channel === "object") {
    if ("rawPosition" in channel && typeof (channel as { rawPosition: unknown }).rawPosition === "number") {
      return (channel as { rawPosition: number }).rawPosition;
    }
    if ("position" in channel && typeof (channel as { position: unknown }).position === "number") {
      return (channel as { position: number }).position;
    }
  }
  return 0;
}

function listGuildTextChannels(guild: Guild | undefined): ChannelOption[] {
  if (!guild) return [];
  return [...guild.channels.cache.values()]
    .filter((ch) => ch.type === ChannelType.GuildText)
    .sort((a, b) => channelPosition(a) - channelPosition(b))
    .map((ch) => ({
      id: ch.id,
      name: ch.name,
      parentId: "parentId" in ch ? ch.parentId : null,
    }));
}

function listGuildCategories(guild: Guild | undefined, takenBy: Map<string, string>): CategoryOption[] {
  if (!guild) return [];
  return [...guild.channels.cache.values()]
    .filter((ch) => ch.type === ChannelType.GuildCategory)
    .sort((a, b) => channelPosition(a) - channelPosition(b))
    .map((ch) => ({
      id: ch.id,
      name: ch.name,
      takenByConfedId: takenBy.get(ch.id) ?? null,
    }));
}

function listGuildRoles(guild: Guild | undefined): RoleOption[] {
  if (!guild) return [];
  return [...guild.roles.cache.values()]
    .filter((role) => role.id !== guild.id)
    .sort((a, b) => b.position - a.position)
    .map((role) => ({
      id: role.id,
      name: role.name,
      color: role.hexColor,
      position: role.position,
    }));
}

function channelsMap(source: ConfedSettings): Record<ChannelKind, string | null> {
  return {
    defense: source[CHANNEL_FIELD.defense] ?? null,
    defcalls: source[CHANNEL_FIELD.defcalls] ?? null,
    scout: source[CHANNEL_FIELD.scout] ?? null,
    push: source[CHANNEL_FIELD.push] ?? null,
  };
}

/**
 * Full setup state for the Setup page: config, checklist status, unreachable-world date,
 * pickable channels per confed category, categories, roles and permissions.
 */
export function querySetup(client: Client, guildId: string): SetupQueryResult {
  const config = getGuildConfig(guildId);
  const guild = client.guilds.cache.get(guildId);
  const confedList = config.confeds ?? [];
  const takenBy = new Map<string, string>(confedList.map((c) => [c.categoryId, c.id]));

  const textChannels = listGuildTextChannels(guild);
  const categories = listGuildCategories(guild, takenBy);
  const categoryNameById = new Map(categories.map((cat) => [cat.id, cat.name]));
  const roles = listGuildRoles(guild);

  const mainPickable = textChannels.filter((ch) => !ch.parentId || !takenBy.has(ch.parentId));
  const main: ScopeSetupView = {
    id: "main",
    name: "Main",
    categoryId: null,
    categoryName: null,
    channels: channelsMap(config),
    scoutRoleId: config.scoutRoleId ?? null,
    status: setupStatus(config),
    pickableChannels: mainPickable,
  };

  const confeds: ScopeSetupView[] = confedList.map((confed) => {
    const scopeCfg = getScopeConfig({ guildId, confedId: confed.id });
    return {
      id: confed.id,
      name: confed.name,
      categoryId: confed.categoryId,
      categoryName: categoryNameById.get(confed.categoryId) ?? null,
      channels: channelsMap(confed),
      scoutRoleId: confed.scoutRoleId ?? null,
      status: setupStatus(scopeCfg),
      pickableChannels: textChannels.filter((ch) => ch.parentId === confed.categoryId),
    };
  });

  const serverKey = config.serverKey ?? null;
  const unreachableSince = getUnreachableSince(config.serverKey);
  const unreachableWarning =
    unreachableSince && serverKey ? errors.serverUnreachable(serverKey, unreachableSince) : null;

  const knownSet = new Set<string>();
  if (serverKey) knownSet.add(serverKey);
  for (const s of getAllConfiguredServers()) knownSet.add(s.serverKey);

  return {
    serverKey,
    serverTimezone: config.serverTimezone ?? null,
    unreachableSince,
    unreachableWarning,
    knownServers: [...knownSet],
    accountReminderChannelId: config.accountReminderChannelId ?? null,
    main,
    confeds,
    textChannels,
    categories,
    roles,
    permissions: {
      request: permissionRoles(config, "request"),
      manage: permissionRoles(config, "manage"),
      summary: buildPermissionSummary(config),
    },
  };
}

/** Permission role lists and human-readable summary (`/permissions show`). */
export function queryPermissions(client: Client, guildId: string): PermissionsQueryResult {
  const config = getGuildConfig(guildId);
  const roles = listGuildRoles(client.guilds.cache.get(guildId));
  const roleMap = new Map(roles.map((r) => [r.id, r]));
  const hydrate = (ids: string[]): RoleOption[] =>
    ids.map((id) => roleMap.get(id) ?? { id, name: id, color: "#000000", position: 0 });
  const request = permissionRoles(config, "request");
  const manage = permissionRoles(config, "manage");
  return {
    request,
    manage,
    requestRoles: hydrate(request),
    manageRoles: hydrate(manage),
    summary: buildPermissionSummary(config),
    labels: PERMISSION_LABEL,
  };
}
