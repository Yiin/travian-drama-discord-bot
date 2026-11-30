import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { Client } from "discord.js";
import {
  ACCOUNT_LINK_BUTTON_PREFIX,
  SETUP_OPEN_BUTTON_ID,
  SETUP_PING_ADMIN_BUTTON_ID,
  asConfirm,
  errorButtons,
} from "../actions/messages";
import { checkConfigAdmin } from "../actions/permissions";
import type { ActionContext, ActionSuccess, PlainActionResult } from "../actions/types";

/** Errors the web layer gives before any action runs. Action errors come from `src/actions/messages.ts`. */
export const webErrors = {
  signIn: "⚠️ **Sign in first.**",
  notFound: "⚠️ **Not found.** You are not a member of this server, or you cannot see this confed.",
  badOrigin: "⚠️ **Request blocked.** It did not come from this site.",
  badBody: "⚠️ **Some fields are not valid.** Check them and try again.",
  tooMany: "⚠️ **Too many changes at once.** Wait a minute and try again.",
  notReady: "⚠️ **The bot is starting.** Try again in a moment.",
  signInNotConfigured: "Sign-in is not configured yet.",
  signInFailed: "Sign-in failed. Go back and try again.",
} as const;

/** `{ error }` with a status, for web-layer failures. */
export function webError(c: Context, status: ContentfulStatusCode, error: string) {
  return c.json({ ok: false as const, error }, status);
}

/** Names for every `<@id>`, `<@&id>` and `<#id>` in action strings, so the web can render them. */
export interface Mentions {
  users: Record<string, string>;
  roles: Record<string, { name: string; color: string }>;
  channels: Record<string, string>;
}

const MENTION = /<(@!?|@&|#)(\d{5,25})>/g;

/** Resolves mentions from the gateway cache. Unknown IDs are left out; the UI shows them raw. */
export function resolveMentions(client: Client, guildId: string, texts: (string | undefined)[]): Mentions {
  const out: Mentions = { users: {}, roles: {}, channels: {} };
  const guild = client.guilds.cache.get(guildId);
  for (const text of texts) {
    if (!text) continue;
    for (const [, kind, id] of text.matchAll(MENTION)) {
      if (kind === "@&") {
        const role = guild?.roles.cache.get(id);
        if (role) out.roles[id] = { name: role.name, color: role.hexColor };
      } else if (kind === "#") {
        const channel = guild?.channels.cache.get(id) ?? client.channels.cache.get(id);
        if (channel && "name" in channel && channel.name) out.channels[id] = channel.name;
      } else {
        const name = guild?.members.cache.get(id)?.displayName ?? client.users.cache.get(id)?.displayName;
        if (name) out.users[id] = name;
      }
    }
  }
  return out;
}

/** The fix the Discord error reply offers as a button, as a word the UI can act on. */
export type ErrorFix = "link-account" | "open-setup" | "ping-admin";

function errorFix(error: string, context: ActionContext): ErrorFix | undefined {
  const button = errorButtons(error, { admin: checkConfigAdmin(context) === null })[0]?.components[0]?.toJSON();
  const id = button && "custom_id" in button ? button.custom_id : undefined;
  if (!id) return undefined;
  if (id.startsWith(ACCOUNT_LINK_BUTTON_PREFIX)) return "link-account";
  if (id === SETUP_OPEN_BUTTON_ID) return "open-setup";
  if (id === SETUP_PING_ADMIN_BUTTON_ID) return "ping-admin";
  return undefined;
}

export type ActionEnvelope =
  | { ok: true; actionId?: number; confirm: string; audit?: string; mentions: Mentions }
  | { ok: false; error: string; fix?: ErrorFix; mentions: Mentions };

/**
 * The design's mutation envelope for any action result. Failures answer 200
 * with `ok: false`: the action ran and said no, the same as in Discord.
 * Results that record no undo entry have no `actionId` and no `audit`.
 */
export function actionEnvelope(context: ActionContext, result: ActionSuccess | PlainActionResult): ActionEnvelope {
  if (!result.success) {
    return {
      ok: false,
      error: result.error,
      fix: errorFix(result.error, context),
      mentions: resolveMentions(context.client, context.guildId, [result.error]),
    };
  }
  if (!("actionText" in result)) {
    return { ok: true, confirm: result.confirmText, mentions: resolveMentions(context.client, context.guildId, [result.confirmText]) };
  }
  // The same reply the slash commands give.
  const confirm = result.confirmText ?? asConfirm(result.actionText);
  return {
    ok: true,
    // Same rule as confirmation(): only a recorded action (id > 0) gets an Undo button.
    actionId: result.actionId > 0 ? result.actionId : undefined,
    confirm,
    audit: result.actionText,
    mentions: resolveMentions(context.client, context.guildId, [confirm, result.actionText]),
  };
}
