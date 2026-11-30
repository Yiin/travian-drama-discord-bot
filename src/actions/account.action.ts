import { TextChannel } from "discord.js";
import { transaction } from "../db";
import {
  addSitter,
  deleteAccount,
  getAccountForUser,
  isNotPlaying,
  markNotPlaying,
  removeSitter,
  renameAccount,
  setAccount,
} from "../services/player-accounts";
import { renameAccountInPushRequests } from "../services/push-requests";
import { renameAccountInPushStats } from "../services/push-stats";
import { postAccountReminder } from "../services/account-reminder-message";
import { guildScopes } from "../config/scope";
import { ARROW } from "../utils/format";
import { cmd, errors } from "./messages";
import { checkConfigAdmin } from "./permissions";
import { ActionContext, PlainActionResult } from "./types";

/*
 * Linked accounts and sitters are guild-wide. None of these actions is
 * undoable. Any member may link or unlink any member, as `/account link user:`
 * always allowed.
 */

/** Link a Discord user to an in-game account (`/account link`, the Link account modal). */
export function executeAccountLinkAction(
  context: ActionContext,
  input: { name: string; userId?: string }
): PlainActionResult<{ previousName: string | null; name: string }> {
  const name = input.name.trim();
  if (!name) return { success: false, error: errors.invalidAccountName() };
  const userId = input.userId ?? context.userId;
  const previousName = getAccountForUser(context.guildId, userId);
  setAccount(context.guildId, userId, name);

  const who = userId === context.userId ? "You are" : `<@${userId}> is`;
  const confirmText =
    previousName === name
      ? `✅ ${who} already linked to **${name}**.`
      : previousName
        ? `✅ ${who} now linked to **${name}** (was **${previousName}**).`
        : `✅ ${who} now linked to **${name}**.`;
  return { success: true, confirmText, previousName, name };
}

/** Remove a user's account link (`/account unlink`). */
export function executeAccountUnlinkAction(context: ActionContext, input: { userId?: string }): PlainActionResult {
  const userId = input.userId ?? context.userId;
  const isSelf = userId === context.userId;
  const previousName = getAccountForUser(context.guildId, userId);
  if (!previousName) return { success: false, error: errors.noLinkedAccount(userId, isSelf) };
  deleteAccount(context.guildId, userId);
  return {
    success: true,
    confirmText: isSelf ? `✅ Unlinked **${previousName}**.` : `✅ Unlinked **${previousName}** from <@${userId}>.`,
  };
}

/**
 * Rename an in-game account everywhere: the link, and every confed's push
 * requests and push stats (`/account rename`). Config admins only.
 */
export function executeAccountRenameAction(
  context: ActionContext,
  input: { oldName: string; newName: string }
): PlainActionResult {
  const denied = checkConfigAdmin(context);
  if (denied) return { success: false, error: denied };
  const oldName = input.oldName.trim();
  const newName = input.newName.trim();
  if (!oldName || !newName) return { success: false, error: errors.enterBothNames() };
  if (oldName === newName) return { success: false, error: errors.sameNames() };

  const { accountRenamed, pushUpdates, statsUpdates } = transaction(() => {
    const renamed = renameAccount(context.guildId, oldName, newName);
    let push = 0;
    let stats = 0;
    for (const scope of guildScopes(context.guildId)) {
      push += renameAccountInPushRequests(scope, oldName, newName);
      stats += renameAccountInPushStats(scope, oldName, newName);
    }
    return { accountRenamed: renamed, pushUpdates: push, statsUpdates: stats };
  });
  if (!accountRenamed && pushUpdates === 0 && statsUpdates === 0) {
    return { success: false, error: errors.accountNotFound(oldName) };
  }

  const parts = [`✅ Renamed **${oldName}** ${ARROW} **${newName}**.`];
  if (accountRenamed) parts.push("• Player link updated");
  if (pushUpdates > 0) parts.push(`• ${pushUpdates} push request reference(s) updated`);
  if (statsUpdates > 0) parts.push(`• ${statsUpdates} push stats record(s) updated`);
  return { success: true, confirmText: parts.join("\n") };
}

/** Mark the actor as not playing this server (the reminder's Not playing button). */
export function executeAccountNotPlayingAction(context: ActionContext): PlainActionResult {
  if (isNotPlaying(context.guildId, context.userId)) {
    return {
      success: false,
      error: `You are already marked as not playing. If you are playing, press **Add** or use ${cmd("account link")}.`,
    };
  }
  markNotPlaying(context.guildId, context.userId);
  return {
    success: true,
    confirmText: `✅ Marked as not playing. If you change your mind, press **Add** or use ${cmd("account link")}.`,
  };
}

/**
 * Post the account-link reminder in a text channel, replacing the old one
 * (`/account reminder`, the setup panel button). Config admins only.
 */
export async function executeAccountReminderPostAction(
  context: ActionContext,
  input: { channelId: string }
): Promise<PlainActionResult<{ channelId: string }>> {
  const denied = checkConfigAdmin(context);
  if (denied) return { success: false, error: denied };
  const channel = await context.client.channels.fetch(input.channelId).catch(() => null);
  if (!(channel instanceof TextChannel) || channel.guildId !== context.guildId) {
    return { success: false, error: errors.notTextChannel() };
  }
  await postAccountReminder(context.client, context.guildId, channel);
  return {
    success: true,
    channelId: channel.id,
    confirmText: `✅ Account-link reminder posted in <#${channel.id}>.`,
  };
}

const quoted = (names: string[]) => `**${names.join("**, **")}**`;

/** Make the actor a sitter for these accounts (`/sitter set`). */
export function executeSitterAddAction(context: ActionContext, input: { names: string[] }): PlainActionResult {
  const names = input.names.map((name) => name.trim()).filter(Boolean);
  if (names.length === 0) return { success: false, error: errors.enterPlayerNames() };
  const added = addSitter(context.guildId, context.userId, names);
  if (added.length === 0) return { success: true, confirmText: `You are already a sitter for: ${quoted(names)}` };
  if (added.length === names.length) return { success: true, confirmText: `You are now a sitter for: ${quoted(added)}` };
  const alreadySitting = names.filter((n) => !added.includes(n));
  return {
    success: true,
    confirmText: `Added as sitter for: ${quoted(added)}\nAlready sitting: ${quoted(alreadySitting)}`,
  };
}

/** Stop being a sitter for these accounts (`/sitter del`). */
export function executeSitterRemoveAction(context: ActionContext, input: { names: string[] }): PlainActionResult {
  const names = input.names.map((name) => name.trim()).filter(Boolean);
  if (names.length === 0) return { success: false, error: errors.enterPlayerNames() };
  const removed = removeSitter(context.guildId, context.userId, names);
  if (removed.length === 0) return { success: true, confirmText: `You are not a sitter for any of: ${quoted(names)}` };
  if (removed.length === names.length) return { success: true, confirmText: `Removed as sitter for: ${quoted(removed)}` };
  const notSitting = names.filter((n) => !removed.includes(n));
  return {
    success: true,
    confirmText: `Removed as sitter for: ${quoted(removed)}\nWasn't sitting: ${quoted(notSitting)}`,
  };
}
