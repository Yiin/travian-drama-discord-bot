import { Client, ContainerBuilder, TextChannel, TextDisplayBuilder } from "discord.js";
import {
  addConfed,
  Confed,
  ConfedSettings,
  getConfed,
  getGuildConfig,
  getScopeConfig,
  GuildConfig,
  removeConfed,
  setConfedSetting,
  setServerKey,
  setServerTimezone,
} from "../config/guild-config";
import { categoryOf, Scope, sameScope, scopeOfChannel } from "../config/scope";
import { updateMapData } from "../services/map-data";
import { syncLobbyWorlds } from "../services/worlds";
import { classifyMapError } from "../services/map-status";
import { isValidTimezone } from "../utils/time";
import { normalizeServerKey, isValidServerKey } from "../utils/server-key";
import { updateGlobalMessage } from "../services/defense-message";
import { refreshHubChannel } from "../services/def-calls-message";
import { v2 } from "../services/panel";
import { ChannelKind, cmd, errors, success } from "./messages";
import { checkCommandDefault, checkConfigAdmin } from "./permissions";
import { ActionContext, PlainActionResult } from "./types";

/**
 * Setup steps shared by `/setup …`, the setup panel and the web. The `apply*`
 * steps are ungated and return the user-facing text; every surface calls the
 * gated `execute*Action` wrappers at the bottom.
 */

export type SetupResult = { ok: true; text: string } | { ok: false; error: string };

export async function applyServerKey(guildId: string, rawKey: string): Promise<SetupResult> {
  const serverKey = normalizeServerKey(rawKey);
  if (!isValidServerKey(serverKey)) {
    return {
      ok: false,
      error: "⚠️ **That is not a Travian server key.** Use the form `ts31.x3.europe` or `finals`.",
    };
  }

  setServerKey(guildId, serverKey);
  await syncLobbyWorlds([serverKey]);
  try {
    await updateMapData(serverKey);
    return { ok: true, text: `✅ Travian server set to \`${serverKey}\`. Map data downloaded.` };
  } catch (error) {
    const classified = classifyMapError(error);
    if (classified.kind === "unknown") {
      console.error("[Setup] Failed to download map data:", error);
    } else {
      console.warn(`[Setup] ${serverKey} unreachable (${classified.kind}: ${classified.code})`);
    }
    return {
      ok: true,
      text: `✅ Travian server set to \`${serverKey}\`. ⚠️ Map data could not be downloaded yet; the bot will retry.`,
    };
  }
}

export function applyTimezone(guildId: string, rawValue: string): SetupResult {
  const value = rawValue.trim();
  if (!value || value.toLowerCase() === "clear") {
    setServerTimezone(guildId, null);
    return { ok: true, text: "✅ Timezone cleared. Typed times are read as UTC." };
  }
  if (!isValidTimezone(value)) {
    return {
      ok: false,
      error: `⚠️ **Unknown timezone \`${value}\`.** Use an IANA name, for example \`Europe/Vilnius\`.`,
    };
  }
  setServerTimezone(guildId, value);
  return { ok: true, text: `✅ Timezone set to \`${value}\`. Typed times are read as local time there.` };
}

export const CHANNEL_KIND_LABEL: Record<ChannelKind, string> = {
  defense: "Stack requests",
  defcalls: "Defense calls",
  scout: "Scouting",
  push: "Resource pushes",
};

export const CHANNEL_FIELD: Record<ChannelKind, keyof ConfedSettings> = {
  defense: "defenseChannelId",
  defcalls: "defCallsChannelId",
  scout: "scoutChannelId",
  push: "pushChannelId",
};

/**
 * A confed's channels must sit in its category, and the main confed's channels
 * outside every confed category. Otherwise commands run there would land in
 * another confed.
 */
export async function applyChannel(client: Client, scope: Scope, kind: ChannelKind, channelId: string): Promise<SetupResult> {
  const channelScope = await scopeOfChannel(client, scope.guildId, channelId);
  if (!sameScope(channelScope, scope)) {
    const target = getConfed(scope);
    const owner = getConfed(channelScope);
    if (target) return { ok: false, error: errors.channelOutsideConfed(channelId, target.name, target.categoryId) };
    if (owner) return { ok: false, error: errors.channelInOtherConfed(channelId, owner.name) };
  }
  setConfedSetting(scope, CHANNEL_FIELD[kind], channelId);
  return { ok: true, text: `✅ ${CHANNEL_KIND_LABEL[kind]}${forConfed(scope)} now go to <#${channelId}>.` };
}

export function applyScoutRole(scope: Scope, roleId: string | null): SetupResult {
  setConfedSetting(scope, "scoutRoleId", roleId);
  return {
    ok: true,
    text: roleId ? `✅ Scout requests${forConfed(scope)} now mention <@&${roleId}>.` : `✅ Scout role${forConfed(scope)} cleared.`,
  };
}

/** ` for **BBCTM**` for a confed, empty for the main confed. */
function forConfed(scope: Scope): string {
  const confed = getConfed(scope);
  return confed ? ` for **${confed.name}**` : "";
}

/** Display name of a scope: the confed name, or "main" for the main confed. */
export function scopeName(scope: Scope): string {
  return getConfed(scope)?.name ?? "main";
}

export type AddConfedResult = { ok: true; confed: Confed; text: string } | { ok: false; error: string };

export async function applyAddConfed(client: Client, guildId: string, rawName: string, categoryId: string): Promise<AddConfedResult> {
  const name = rawName.trim();
  const config = getGuildConfig(guildId);
  const confeds = config.confeds ?? [];
  const sameCategory = confeds.find((c) => c.categoryId === categoryId);
  if (sameCategory) return { ok: false, error: errors.categoryTaken(sameCategory.name) };
  if (confeds.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
    return { ok: false, error: errors.confedNameTaken(name) };
  }

  // The main confed's channels may not move into the new confed by accident
  const mainChannels = Object.values(CHANNEL_FIELD)
    .map((field) => config[field])
    .filter((id): id is string => !!id);
  const inCategory: string[] = [];
  for (const channelId of mainChannels) {
    if ((await categoryOf(client, channelId)) === categoryId) inCategory.push(channelId);
  }
  if (inCategory.length > 0) return { ok: false, error: errors.categoryHoldsMainChannels(inCategory) };

  const confed = addConfed(guildId, name, categoryId);
  return {
    ok: true,
    confed,
    text: `✅ Confed **${name}** added. Commands in <#${categoryId}> now use its own channels. Pick them below.`,
  };
}

export function applyRemoveConfed(guildId: string, confedId: string): SetupResult {
  const confed = getConfed({ guildId, confedId });
  if (!confed) return { ok: false, error: errors.confedNotFound() };
  removeConfed(guildId, confedId);
  return {
    ok: true,
    text: `✅ Confed **${confed.name}** removed. Commands in <#${confed.categoryId}> now use the main confed. Its requests stay saved. Delete its old panels so nobody presses their buttons.`,
  };
}

// --- Setup status ---

export interface SetupStatus {
  server: boolean;
  channels: Record<ChannelKind, boolean>;
  channelCount: number;
  timezone: boolean;
  scoutRole: boolean;
  /** Server plus at least one channel: enough to post the first panels. */
  canFinish: boolean;
  /** Every channel set. */
  complete: boolean;
}

export const CHANNEL_KINDS = Object.keys(CHANNEL_FIELD) as ChannelKind[];

export function setupStatus(config: GuildConfig): SetupStatus {
  const channels = {
    defense: !!config.defenseChannelId,
    defcalls: !!config.defCallsChannelId,
    scout: !!config.scoutChannelId,
    push: !!config.pushChannelId,
  };
  const channelCount = Object.values(channels).filter(Boolean).length;
  const server = !!config.serverKey;
  return {
    server,
    channels,
    channelCount,
    timezone: !!config.serverTimezone,
    scoutRole: !!config.scoutRoleId,
    canFinish: server && channelCount > 0,
    complete: server && channelCount === CHANNEL_KINDS.length,
  };
}

// --- Gated actions: the surfaces call these, never the apply* steps above ---

function checkSetupAdmin(context: ActionContext): string | null {
  return checkConfigAdmin(context) ?? checkCommandDefault(context, "setup");
}

function toAction(result: SetupResult): PlainActionResult {
  return result.ok ? { success: true, confirmText: result.text } : { success: false, error: result.error };
}

/** Set the Travian server key and download its map (guild-wide). */
export async function executeSetupServerAction(context: ActionContext, input: { key: string }): Promise<PlainActionResult> {
  const denied = checkSetupAdmin(context);
  if (denied) return { success: false, error: denied };
  return toAction(await applyServerKey(context.guildId, input.key));
}

/** Set or clear (`""` or `clear`) the server timezone (guild-wide). */
export function executeSetupTimezoneAction(context: ActionContext, input: { value: string }): PlainActionResult {
  const denied = checkSetupAdmin(context);
  if (denied) return { success: false, error: denied };
  return toAction(applyTimezone(context.guildId, input.value));
}

/** Point one of the scope's four channels at `channelId`. */
export async function executeSetupChannelAction(
  context: ActionContext,
  input: { kind: ChannelKind; channelId: string }
): Promise<PlainActionResult> {
  const denied = checkSetupAdmin(context);
  if (denied) return { success: false, error: denied };
  return toAction(await applyChannel(context.client, context.scope, input.kind, input.channelId));
}

/** Set or clear (`null`) the scope's scout role. */
export function executeSetupScoutRoleAction(context: ActionContext, input: { roleId: string | null }): PlainActionResult {
  const denied = checkSetupAdmin(context);
  if (denied) return { success: false, error: denied };
  if (!input.roleId && !getScopeConfig(context.scope).scoutRoleId) return { success: false, error: errors.noScoutRole() };
  return toAction(applyScoutRole(context.scope, input.roleId));
}

/** Bind a new confed to a Discord category (guild-wide). */
export async function executeConfedAddAction(
  context: ActionContext,
  input: { name: string; categoryId: string }
): Promise<PlainActionResult<{ confed: Confed }>> {
  const denied = checkSetupAdmin(context);
  if (denied) return { success: false, error: denied };
  const result = await applyAddConfed(context.client, context.guildId, input.name, input.categoryId);
  return result.ok ? { success: true, confed: result.confed, confirmText: result.text } : { success: false, error: result.error };
}

/** Remove a confed; its data stays saved (guild-wide). */
export function executeConfedRemoveAction(context: ActionContext, input: { confedId: string }): PlainActionResult {
  const denied = checkSetupAdmin(context);
  if (denied) return { success: false, error: denied };
  return toAction(applyRemoveConfed(context.guildId, input.confedId));
}

/**
 * Post the scope's first panels (stack panel, def-call hub, hints) once the
 * server and one channel are set.
 */
export async function executeSetupFinishAction(context: ActionContext): Promise<PlainActionResult> {
  const denied = checkSetupAdmin(context);
  if (denied) return { success: false, error: denied };
  if (!setupStatus(getScopeConfig(context.scope)).canFinish) return { success: false, error: errors.setupIncomplete() };
  await postInitialPanels(context.client, context.scope);
  return { success: true, confirmText: success.setupFinished() };
}

/** Fill the configured channels so none stays blank after setup. */
async function postInitialPanels(client: Client, scope: Scope): Promise<void> {
  const config = getScopeConfig(scope);
  if (config.defenseChannelId) {
    await updateGlobalMessage(client, scope).catch((error) => console.error("[Setup] stack panel:", error));
  }
  if (config.defCallsChannelId) {
    await refreshHubChannel(client, scope).catch((error) => console.error("[Setup] def-call hub:", error));
  }
  if (config.pushChannelId) {
    await postHintIfEmpty(client, config.pushChannelId, `📦 Push requests appear here as threads. Start one with ${cmd("push request")}.`);
  }
  if (config.scoutChannelId) {
    await postHintIfEmpty(client, config.scoutChannelId, `🔭 Scout requests appear here. Ask with ${cmd("scout request")}.`);
  }
}

async function postHintIfEmpty(client: Client, channelId: string, content: string): Promise<void> {
  const channel = (await client.channels.fetch(channelId).catch(() => null)) as TextChannel | null;
  if (!channel) return;
  const recent = await channel.messages.fetch({ limit: 20 }).catch(() => null);
  if (recent?.some((m) => m.author.id === client.user?.id)) return;
  const hint = new ContainerBuilder().setAccentColor(0x4e5058).addTextDisplayComponents(new TextDisplayBuilder().setContent(content));
  await channel.send(v2({ components: [hint], allowedMentions: { parse: [] } })).catch((error) =>
    console.error(`[Setup] hint in ${channelId}:`, error),
  );
}

// --- Ping admin ---

const PING_ADMIN_INTERVAL_MS = 10 * 60 * 1000;
const lastAdminPing = new Map<string, number>();

/** One admin ping per guild per 10 minutes. Returns true when this call may post. */
export function shouldPingAdmin(guildId: string, now = Date.now()): boolean {
  const last = lastAdminPing.get(guildId);
  if (last !== undefined && now - last < PING_ADMIN_INTERVAL_MS) return false;
  lastAdminPing.set(guildId, now);
  return true;
}

export function resetAdminPingsForTests(): void {
  lastAdminPing.clear();
}

/**
 * Ask the admins to finish setup with a note in `channelId`. Anyone may ask;
 * a guild gets at most one note per 10 minutes.
 */
export async function executePingAdminAction(context: ActionContext, input: { channelId: string }): Promise<PlainActionResult> {
  if (!shouldPingAdmin(context.guildId)) return { success: true, confirmText: success.adminAlreadyPinged() };
  const channel = await context.client.channels.fetch(input.channelId).catch(() => null);
  if (channel && channel.isSendable()) {
    await channel.send({
      content: `<@${context.userId}> needs an admin to run ${cmd("setup panel")} before the bot can be used here.`,
      allowedMentions: { users: [context.userId] },
    });
  }
  return { success: true, confirmText: success.adminPinged() };
}
