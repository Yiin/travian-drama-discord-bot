import { Hono, type Context } from "hono";
import { validator } from "hono/validator";
import { z } from "zod";
import {
  executeAccountLinkAction,
  executeAccountNotPlayingAction,
  executeAccountReminderPostAction,
  executeAccountRenameAction,
  executeAccountUnlinkAction,
  executeSitterAddAction,
  executeSitterRemoveAction,
} from "../../actions/account.action";
import { runInScope } from "../../actions/queue";
import type { ActionContext, PlainActionResult } from "../../actions/types";
import { getGuildConfig } from "../../config/guild-config";
import { mainScope } from "../../config/scope";
import { queryAccounts } from "../../queries/accounts";
import { contextFromMember } from "../context";
import type { MemberDirectory } from "../directory";
import type { GuildEnv } from "../env";
import { actionEnvelope, resolveMentions, webError, type ActionEnvelope } from "../result";

interface UserSummary {
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

const MAX_RESOLVED_USERS = 100;

function guildContext(c: Context<GuildEnv>): ActionContext {
  return {
    ...contextFromMember(c.var.deps.client, c.var.member, mainScope(c.var.member.guildId)),
    surface: "web",
  };
}

function plainEnvelope(ctx: ActionContext, result: PlainActionResult): ActionEnvelope {
  if (!result.success) return actionEnvelope(ctx, result);
  return {
    ok: true,
    confirm: result.confirmText,
    audit: "",
    mentions: resolveMentions(ctx.client, ctx.guildId, [result.confirmText]),
  };
}

function jsonBody<T extends z.ZodType>(schema: T) {
  return validator("json", (value, c) => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) return webError(c, 400, "⚠️ **Invalid input.** Check the fields and try again.");
    return parsed.data as z.infer<T>;
  });
}

async function resolveUsers(
  directory: MemberDirectory,
  guildId: string,
  userIds: string[]
): Promise<Record<string, UserSummary>> {
  const unique = [...new Set(userIds)].slice(0, MAX_RESOLVED_USERS);
  const resolved = await Promise.all(unique.map((id) => directory.member(guildId, id).catch(() => null)));
  const out: Record<string, UserSummary> = {};
  for (const [i, member] of resolved.entries()) {
    if (!member) continue;
    out[unique[i]] = {
      username: member.username,
      displayName: member.displayName,
      avatarUrl: member.avatarUrl,
    };
  }
  return out;
}

const unlinkQuery = validator("query", (value) => ({
  userId: typeof value.userId === "string" ? value.userId : undefined,
}));

const linkSchema = z.object({
  name: z.string().max(50),
  userId: z.string().regex(/^\d+$/).optional(),
});

const renameSchema = z.object({
  old: z.string(),
  new: z.string().max(50),
});

const reminderSchema = z.object({
  channelId: z.string().regex(/^\d+$/).optional(),
});

const sittersSchema = z.object({
  names: z.array(z.string()),
});

/** Accounts and sitters (`/account`, `/sitter`): G/accounts, G/sitters. */
export const guild = new Hono<GuildEnv>()
  .get("/accounts", async (c) => {
    const { member, deps } = c.var;
    const data = queryAccounts(member.guildId, member.userId);
    const allIds = [
      member.userId,
      ...data.notPlaying,
      ...data.players.flatMap((p) => [...p.owners, ...p.sitters]),
    ];
    const users = await resolveUsers(deps.directory, member.guildId, allIds);
    return c.json({ ...data, users });
  })
  .put("/accounts/link", jsonBody(linkSchema), async (c) => {
    const ctx = guildContext(c);
    const body = c.req.valid("json");
    const result = await runInScope(ctx.scope, () =>
      executeAccountLinkAction(ctx, { name: body.name, userId: body.userId })
    );
    return c.json(plainEnvelope(ctx, result));
  })
  .delete("/accounts/link", unlinkQuery, async (c) => {
    const ctx = guildContext(c);
    const userId = c.req.valid("query").userId;
    if (userId !== undefined && userId !== "" && !/^\d+$/.test(userId)) {
      return webError(c, 400, "⚠️ **Invalid user ID.**");
    }
    const result = await runInScope(ctx.scope, () =>
      executeAccountUnlinkAction(ctx, { userId: userId || undefined })
    );
    return c.json(plainEnvelope(ctx, result));
  })
  .post("/accounts/rename", jsonBody(renameSchema), async (c) => {
    const ctx = guildContext(c);
    const body = c.req.valid("json");
    const result = await runInScope(ctx.scope, () =>
      executeAccountRenameAction(ctx, { oldName: body.old, newName: body.new })
    );
    return c.json(plainEnvelope(ctx, result));
  })
  .post("/accounts/not-playing", async (c) => {
    const ctx = guildContext(c);
    const result = await runInScope(ctx.scope, () => executeAccountNotPlayingAction(ctx));
    return c.json(plainEnvelope(ctx, result));
  })
  .post("/accounts/reminder", jsonBody(reminderSchema), async (c) => {
    const ctx = guildContext(c);
    const body = c.req.valid("json");
    const channelId = body.channelId ?? getGuildConfig(ctx.guildId).accountReminderChannelId ?? "";
    const result = await runInScope(ctx.scope, () => executeAccountReminderPostAction(ctx, { channelId }));
    return c.json(plainEnvelope(ctx, result));
  })
  .post("/sitters", jsonBody(sittersSchema), async (c) => {
    const ctx = guildContext(c);
    const body = c.req.valid("json");
    const result = await runInScope(ctx.scope, () => executeSitterAddAction(ctx, { names: body.names }));
    return c.json(plainEnvelope(ctx, result));
  })
  .delete("/sitters", jsonBody(sittersSchema), async (c) => {
    const ctx = guildContext(c);
    const body = c.req.valid("json");
    const result = await runInScope(ctx.scope, () => executeSitterRemoveAction(ctx, { names: body.names }));
    return c.json(plainEnvelope(ctx, result));
  });
