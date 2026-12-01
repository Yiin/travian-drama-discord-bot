import {
  ActionRowBuilder,
  BaseInteraction,
  ButtonBuilder,
  ButtonStyle,
  chatInputApplicationCommandMention,
  Client,
  Collection,
  GuildMember,
  MessageFlags,
} from "discord.js";
import { isAdmin } from "../utils/permissions";
import type { Permission } from "../config/guild-config";
import type { Command } from "../types";

/**
 * The only place for user-facing error and success wording.
 *
 * Errors:   ⚠️ **What went wrong.** How to fix it.
 * Success:  ✅ What changed. New state.
 */

// --- Command mentions ---

const commandIds = new Map<string, string>();

/** Register every slash command globally and cache their IDs so `cmd()` can render clickable mentions. Call once at ClientReady. */
export async function registerCommands(client: Client, commands: Collection<string, Command>): Promise<void> {
  try {
    const registered = await client.application?.commands.set(commands.map((command) => command.data.toJSON()));
    registered?.forEach((command) => commandIds.set(command.name, command.id));
    console.log(`Registered ${commands.size} slash commands globally`);
  } catch (error) {
    console.error("Failed to register slash commands:", error);
  }
}

/** Clickable `</name sub:id>` mention, or `` `/name sub` `` when the ID is unknown. */
export function cmd(path: string): string {
  const [name, sub, subsub] = path.trim().split(/\s+/);
  const id = commandIds.get(name);
  if (!id) return `\`/${path.trim()}\``;
  if (subsub) return chatInputApplicationCommandMention(name, sub, subsub, id);
  if (sub) return chatInputApplicationCommandMention(name, sub, id);
  return chatInputApplicationCommandMention(name, id);
}

// --- Channel kinds ---

export type ChannelKind = "defense" | "scout" | "defcalls" | "push";

const CHANNEL_LABEL: Record<ChannelKind, string> = {
  defense: "stack requests",
  scout: "scouting",
  defcalls: "defense calls",
  push: "resource pushes",
};

const CHANNEL_SETUP_TYPE: Record<ChannelKind, string> = {
  defense: "Stack requests",
  scout: "Scouting",
  defcalls: "Defense calls",
  push: "Resource pushes",
};

// --- Errors ---

export const errors = {
  guildOnly: () => "⚠️ **This only works inside a server.**",

  notSetUp: () =>
    `⚠️ **Bot is not set up yet.** An admin needs to run ${cmd("setup panel")} to pick the Travian server and channels.`,

  channelMissing: (kind: ChannelKind) =>
    `⚠️ **No ${CHANNEL_LABEL[kind]} channel yet.** An admin can pick one with ${cmd("setup channel")} (type: ${CHANNEL_SETUP_TYPE[kind]}).`,

  channelGone: (kind: ChannelKind) =>
    `⚠️ **The ${CHANNEL_LABEL[kind]} channel no longer exists.** An admin can pick a new one with ${cmd("setup channel")}.`,

  channelPostFailed: (kind: ChannelKind) =>
    `⚠️ **Could not post to the ${CHANNEL_LABEL[kind]} channel.** Check that the bot can send messages there, or ask an admin to pick another channel with ${cmd("setup channel")}.`,

  channelOutsideConfed: (channelId: string, confedName: string, categoryId: string) =>
    `⚠️ **<#${channelId}> is not in the ${confedName} category.** Pick a channel inside <#${categoryId}>, or move the channel there first.`,

  channelInOtherConfed: (channelId: string, confedName: string) =>
    `⚠️ **<#${channelId}> belongs to the ${confedName} confed.** Pick a channel outside the confed categories.`,

  categoryTaken: (confedName: string) =>
    `⚠️ **That category already belongs to the ${confedName} confed.** Pick another category, or remove ${confedName} with ${cmd("setup confed remove")}.`,

  categoryHoldsMainChannels: (channelIds: string[]) =>
    `⚠️ **The main confed uses channels in that category:** ${channelIds.map((id) => `<#${id}>`).join(", ")}. Move them to another category first, or pick another category.`,

  confedNotFound: () => `⚠️ **That confed does not exist.** See the list with ${cmd("setup show")}.`,

  confedNameTaken: (name: string) => `⚠️ **A confed named ${name} already exists.** Pick another name.`,

  notInThread: (what: string) =>
    `⚠️ **This is not a ${what} thread.** Run it inside the thread the bot created for the request.`,

  accountNotLinked: () =>
    `⚠️ **Link your in-game account first.** Run ${cmd("account link")} with your player name.`,

  otherAccountNotLinked: (userId: string) =>
    `⚠️ **<@${userId}> has no linked in-game account.** They can link it with ${cmd("account link")}.`,

  unknownWorld: () =>
    "⚠️ **That game world has no stats here.** Pick one from the list, or leave the world empty for the current one.",

  invalidCoords: () =>
    "⚠️ **Those are not coordinates.** Use the form `123|456` or `-45|89`.",

  invalidCount: (what: string) =>
    `⚠️ **Enter a whole number of ${what} greater than 0.**`,

  countIsZero: (what: string) => `⚠️ **${capitalize(what)} count cannot be 0.**`,

  notFound: (what: string, id?: number | string) =>
    id === undefined
      ? `⚠️ **${capitalize(what)} not found.**`
      : `⚠️ **${capitalize(what)} #${id} not found.** It may have been completed or removed.`,

  invalidAccountName: () => "⚠️ **Enter a valid in-game name.**",

  /** The link modal asks for "your" name. */
  enterPlayerName: () => "⚠️ **Enter your in-game player name.**",

  noLinkedAccount: (userId: string, isSelf: boolean) =>
    isSelf ? "⚠️ **You have no linked in-game account.**" : `⚠️ **<@${userId}> has no linked in-game account.**`,

  enterBothNames: () => "⚠️ **Enter both names.**",

  sameNames: () => "⚠️ **Old and new names are the same.**",

  accountNotFound: (name: string) => `⚠️ **Account ${name} not found.**`,

  notTextChannel: () => "⚠️ **Run this in a text channel.**",

  enterPlayerNames: () => "⚠️ **Enter at least one player name.**",

  scoutDone: () => "⚠️ **This scout request is already done.**",

  notReportLink: () =>
    "⚠️ **That is not a Travian report link.** Open the report in game, copy the address bar, and paste it.",

  defCallClosed: () => "⚠️ **This defense call is closed.** Undo the close first if it was a mistake.",

  noTroopsReported: (accountName: string) =>
    `⚠️ **${accountName} has no troops on this call.** Report troops with ${cmd("def sent")} instead.`,

  mapUnavailable: () =>
    "⚠️ **Map data is not available right now.** Try again in a minute.",

  serverUnreachable: (serverKey: string, sinceDate: string) =>
    `⚠️ **Server \`${serverKey}\` could not be reached since ${sinceDate}.** Set the new server with ${cmd("setup server")}.`,

  adminOnly: () => "⚠️ **Only administrators can do this.**",

  permissionDenied: (permission: Permission, roleIds: string[], requesterMay: boolean) => {
    if (permission === "request") {
      return `⚠️ **You can't create requests.** Ask an admin for one of these roles: ${roleList(roleIds)}.`;
    }
    if (roleIds.length === 0) {
      return `⚠️ **Only ${requesterMay ? "the requester or an admin" : "an admin"} can do this.** Ask one of them to do it.`;
    }
    return `⚠️ **Only ${requesterMay ? "the requester or a manager" : "a manager"} can do this.** Managers have one of these roles: ${roleList(roleIds)}.`;
  },

  undoNotYours: (manageRoleIds: string[]) =>
    manageRoleIds.length === 0
      ? "⚠️ **You can only undo your own actions.** Ask an admin to undo this one."
      : `⚠️ **You can only undo your own actions.** Undoing someone else's needs one of these roles: ${roleList(manageRoleIds)}.`,

  nothingToUndo: () =>
    "⚠️ **You have no recent action to undo.** To undo someone else's action, give its id.",

  administratorOnly: () =>
    "⚠️ **Only server administrators can change permissions.** Manage Channels is not enough. Ask a member with the Administrator permission.",

  roleAlreadyListed: (permission: Permission, roleId: string) =>
    `⚠️ **<@&${roleId}> already has \`${permission}\`.** See the lists with ${cmd("permissions show")}.`,

  roleNotListed: (permission: Permission, roleId: string) =>
    `⚠️ **<@&${roleId}> does not have \`${permission}\`.** See the lists with ${cmd("permissions show")}.`,

  setupIncomplete: () => "⚠️ **Set the server and at least one channel first.**",

  noScoutRole: () => "⚠️ **No scout role is set.** Pick one with the role option.",

  // `/reminder` kept its original wording.
  reminderBadStart: (time: string) =>
    `Invalid start time format: \`${time}\`. Use 24h format like \`10:00\` or \`09:30\`.`,
  reminderBadEnd: (time: string) =>
    `Invalid end time format: \`${time}\`. Use 24h format like \`23:00\` or \`22:30\`.`,
  reminderCreateFailed: () => "Failed to create reminder. Please try again.",
  reminderNotFound: (id: number) => `Reminder **#${id}** not found in this server.`,
  reminderDeleteFailed: (id: number) => `Failed to delete reminder **#${id}**.`,

  generic: () => "⚠️ **Something went wrong.** Try again, and tell an admin if it keeps happening.",
};

function roleList(roleIds: string[]): string {
  return roleIds.map((id) => `<@&${id}>`).join(", ");
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// --- Success ---

export const success = {
  /** `✅ What changed. New state.` */
  text: (whatChanged: string, newState?: string) =>
    newState ? `✅ ${whatChanged} ${newState}` : `✅ ${whatChanged}`,

  /** The result modal names no id: the actor just clicked the card. */
  scoutResultSaved: () => "✅ Result saved. The card now links to the report.",

  /** The link modal: says what changed for "you", then where to go next. */
  accountLinkedViaButton: (previous: string | null, name: string, retry: string) => {
    const message =
      previous && previous !== name
        ? `✅ Updated account: **${previous}** → **${name}**.`
        : previous === name
          ? `✅ You are already linked to **${name}**.`
          : `✅ You are linked to in-game account **${name}**.`;
    return message + (retry ? ` Now retry ${cmd(retry)}.` : " Now retry what you were doing.");
  },

  /** `/account reminder` posts in the channel it ran in, so it names no channel. */
  accountReminderPostedHere: () => "✅ Reminder posted.",

  /** Finish setup. Discord swaps the panel for its "Setup complete" view; the web shows this text. */
  statsReset: (worldLabel: string) => `✅ Defense stats for ${worldLabel} reset. Past worlds keep theirs.`,

  setupFinished: () => "✅ Setup complete. The panels are posted in the channels you set.",

  adminAlreadyPinged: () => "✅ An admin was already pinged in the last 10 minutes. Give them a moment.",
  adminPinged: () => "✅ Posted a note for the admins in this channel.",

  /** `/reminder add` kept its original wording. `nextFire` is a Unix time in seconds. */
  reminderCreated: (id: number, interval: string, from: string, to: string, nextFire: number) =>
    `Reminder **#${id}** created!\n` +
    `Will post every **${interval}** between **${from}** and **${to}** UTC.\n` +
    `Next: <t:${nextFire}:R> (<t:${nextFire}:f>)`,
  reminderDeleted: (id: number) => `Reminder **#${id}** deleted.`,
};

// --- Confirmation payload with Undo and jump link ---

export const UNDO_BUTTON_PREFIX = "undo:";

export interface ConfirmationOptions {
  /** Action ID recorded in action history; adds an Undo button when > 0. */
  actionId?: number;
  /** Message URL of the panel that changed; adds a Link button. */
  panelUrl?: string;
  panelLabel?: string;
}

/** Ephemeral confirmation with optional Undo and jump buttons. */
export function confirmation(content: string, options: ConfirmationOptions = {}) {
  const buttons: ButtonBuilder[] = [];
  if (options.actionId && options.actionId > 0) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(`${UNDO_BUTTON_PREFIX}${options.actionId}`)
        .setLabel("Undo")
        .setStyle(ButtonStyle.Secondary),
    );
  }
  if (options.panelUrl) {
    buttons.push(
      new ButtonBuilder()
        .setLabel(options.panelLabel ?? "Jump to panel")
        .setStyle(ButtonStyle.Link)
        .setURL(options.panelUrl),
    );
  }
  return {
    content,
    components: buttons.length
      ? [new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons)]
      : [],
    flags: MessageFlags.Ephemeral as const,
  };
}

/** Same payload shape, for `editReply` after a deferred ephemeral reply (flags are already set). */
export function confirmationEdit(content: string, options: ConfirmationOptions = {}) {
  const { flags: _flags, ...rest } = confirmation(content, options);
  return rest;
}

/** Ephemeral error payload. */
export function errorReply(content: string) {
  return { content, components: [], flags: MessageFlags.Ephemeral as const };
}

// --- Fix buttons on errors ---

export const ACCOUNT_LINK_BUTTON_PREFIX = "account_link:";
export const SETUP_OPEN_BUTTON_ID = "setup_open_button";
export const SETUP_PING_ADMIN_BUTTON_ID = "setup_ping_admin_button";

const ACCOUNT_NOT_LINKED_MARK = "**Link your in-game account first.**";
const NOT_SET_UP_MARK = "**Bot is not set up yet.**";

/**
 * Buttons that fix the error in place: `Link account` on the not-linked error,
 * `Open setup` (admins) or `Ping an admin` on the not-set-up error.
 * `retry` is the command path to suggest after linking, e.g. "stack sent".
 */
export function errorButtons(content: string, options: { admin?: boolean; retry?: string } = {}): ActionRowBuilder<ButtonBuilder>[] {
  if (content.includes(ACCOUNT_NOT_LINKED_MARK)) {
    return [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`${ACCOUNT_LINK_BUTTON_PREFIX}${options.retry ?? ""}`.slice(0, 100))
          .setLabel("Link account")
          .setStyle(ButtonStyle.Primary),
      ),
    ];
  }
  if (content.includes(NOT_SET_UP_MARK)) {
    return [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        options.admin
          ? new ButtonBuilder().setCustomId(SETUP_OPEN_BUTTON_ID).setLabel("Open setup").setStyle(ButtonStyle.Primary)
          : new ButtonBuilder().setCustomId(SETUP_PING_ADMIN_BUTTON_ID).setLabel("Ping an admin").setStyle(ButtonStyle.Secondary),
      ),
    ];
  }
  return [];
}

/** Command path ("stack sent") of a slash interaction, for the retry hint. Empty for buttons and modals. */
export function interactionCommandPath(interaction: BaseInteraction): string {
  if (!interaction.isChatInputCommand()) return "";
  const group = interaction.options.getSubcommandGroup(false);
  const sub = interaction.options.getSubcommand(false);
  return [interaction.commandName, group, sub].filter(Boolean).join(" ");
}

/** Ephemeral error reply with its fix button, for `interaction.reply(...)`. */
export function failReply(content: string, interaction: BaseInteraction) {
  return {
    content,
    components: errorButtons(content, {
      admin: isAdmin(interaction.member as GuildMember | null),
      retry: interactionCommandPath(interaction),
    }),
    flags: MessageFlags.Ephemeral as const,
  };
}

/** Same payload for `editReply` / `followUp` after a deferred ephemeral reply. */
export function failEdit(content: string, interaction: BaseInteraction) {
  const { flags: _flags, ...rest } = failReply(content, interaction);
  return rest;
}

export function messageUrl(guildId: string, channelId: string, messageId: string): string {
  return `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
}

export function channelUrl(guildId: string, channelId: string): string {
  return `https://discord.com/channels/${guildId}/${channelId}`;
}

/** Turn a public audit line ("<@id> sent **200** to X") into an actor-facing confirmation. */
export function asConfirm(actionText: string): string {
  const stripped = actionText.replace(/^<@!?\d+>\s*/, "").replace(/\s*\(`\/undo \d+`\)\s*$/, "");
  const sentence = stripped.charAt(0).toUpperCase() + stripped.slice(1);
  return `✅ ${sentence}${/[.!?]$/.test(sentence) ? "" : "."}`;
}
