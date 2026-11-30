import { ChannelType } from "discord.js";
import { Hono, type Context } from "hono";
import { validator } from "hono/validator";
import { z } from "zod";
import type { ChannelKind } from "../../actions/messages";
import { checkCommandDefault, checkConfigAdmin } from "../../actions/permissions";
import { executePermissionChangeAction } from "../../actions/permissions.action";
import { runInScope } from "../../actions/queue";
import {
  CHANNEL_KINDS,
  executeConfedAddAction,
  executeConfedRemoveAction,
  executePingAdminAction,
  executeSetupChannelAction,
  executeSetupFinishAction,
  executeSetupScoutRoleAction,
  executeSetupServerAction,
  executeSetupTimezoneAction,
} from "../../actions/setup.action";
import type { ActionContext, PlainActionResult } from "../../actions/types";
import { getGuildConfig, type Permission } from "../../config/guild-config";
import { mainScope } from "../../config/scope";
import { queryPermissions, querySetup } from "../../queries/setup";
import { contextFromMember } from "../context";
import type { GuildEnv, ScopedEnv } from "../env";
import { actionEnvelope, resolveMentions, webError, type ActionEnvelope } from "../result";

const PERMISSIONS: readonly Permission[] = ["request", "manage"];

function guildContext(c: Context<GuildEnv>): ActionContext {
  return {
    ...contextFromMember(c.var.deps.client, c.var.member, mainScope(c.var.member.guildId)),
    surface: "web",
  };
}

function scopedContext(c: Context<ScopedEnv>): ActionContext {
  return { ...c.var.ctx, surface: "web" };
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

function defaultGuildChannelId(ctx: ActionContext): string {
  const guild = ctx.client.guilds.cache.get(ctx.guildId);
  if (guild?.systemChannelId) return guild.systemChannelId;
  const config = getGuildConfig(ctx.guildId);
  const configured =
    config.defenseChannelId ?? config.defCallsChannelId ?? config.pushChannelId ?? config.scoutChannelId;
  if (configured) return configured;
  const firstText = guild
    ? [...guild.channels.cache.values()]
        .filter((ch) => ch.type === ChannelType.GuildText)
        .sort((a, b) => ("rawPosition" in a ? a.rawPosition : 0) - ("rawPosition" in b ? b.rawPosition : 0))[0]
    : undefined;
  return firstText?.id ?? "";
}

const serverSchema = z.object({ key: z.string() });
const timezoneSchema = z.object({ value: z.string() });
const confedAddSchema = z.object({
  name: z.string().trim().min(1).max(40),
  categoryId: z.string().regex(/^\d+$/),
});
const pingAdminSchema = z.object({ channelId: z.string().regex(/^\d+$/).optional() });
const permissionSetSchema = z.object({ roleIds: z.array(z.string().regex(/^\d+$/)) });
const channelSchema = z.object({ channelId: z.string().regex(/^\d+$/) });
const scoutRoleSchema = z.object({ roleId: z.string().regex(/^\d+$/).nullable() });

/** Setup, confeds and permissions (guild-wide): G/setup, G/confeds, G/permissions. */
export const guild = new Hono<GuildEnv>()
  .get("/setup", (c) => {
    const ctx = guildContext(c);
    const denied = checkConfigAdmin(ctx) ?? checkCommandDefault(ctx, "setup");
    if (denied) return webError(c, 403, denied);
    return c.json(querySetup(c.var.deps.client, ctx.guildId));
  })
  .put("/setup/server", jsonBody(serverSchema), async (c) => {
    const ctx = guildContext(c);
    const body = c.req.valid("json");
    const result = await runInScope(ctx.scope, () => executeSetupServerAction(ctx, { key: body.key }));
    return c.json(plainEnvelope(ctx, result));
  })
  .put("/setup/timezone", jsonBody(timezoneSchema), async (c) => {
    const ctx = guildContext(c);
    const body = c.req.valid("json");
    const result = await runInScope(ctx.scope, () => executeSetupTimezoneAction(ctx, { value: body.value }));
    return c.json(plainEnvelope(ctx, result));
  })
  .post("/confeds", jsonBody(confedAddSchema), async (c) => {
    const ctx = guildContext(c);
    const body = c.req.valid("json");
    const result = await runInScope(ctx.scope, () =>
      executeConfedAddAction(ctx, { name: body.name, categoryId: body.categoryId })
    );
    return c.json(plainEnvelope(ctx, result));
  })
  .delete("/confeds/:confedId", async (c) => {
    const ctx = guildContext(c);
    const confedId = c.req.param("confedId");
    const result = await runInScope(ctx.scope, () => executeConfedRemoveAction(ctx, { confedId }));
    return c.json(plainEnvelope(ctx, result));
  })
  .post("/setup/ping-admin", jsonBody(pingAdminSchema), async (c) => {
    const ctx = guildContext(c);
    const body = c.req.valid("json");
    const channelId = body.channelId ?? defaultGuildChannelId(ctx);
    const result = await runInScope(ctx.scope, () => executePingAdminAction(ctx, { channelId }));
    return c.json(plainEnvelope(ctx, result));
  })
  .get("/permissions", (c) => {
    return c.json(queryPermissions(c.var.deps.client, c.var.member.guildId));
  })
  .put("/permissions/:permission", jsonBody(permissionSetSchema), async (c) => {
    const ctx = guildContext(c);
    const raw = c.req.param("permission");
    if (!PERMISSIONS.includes(raw as Permission)) {
      return webError(c, 400, "⚠️ **Unknown permission.** Use `request` or `manage`.");
    }
    const permission = raw as Permission;
    const body = c.req.valid("json");
    const result = await runInScope(ctx.scope, () =>
      executePermissionChangeAction(ctx, { permission, set: body.roleIds })
    );
    return c.json(plainEnvelope(ctx, result));
  });

/** Scoped setup: S/setup/channels/:kind, S/setup/scout-role, S/setup/finish. */
export const scoped = new Hono<ScopedEnv>()
  .put("/setup/channels/:kind", jsonBody(channelSchema), async (c) => {
    const ctx = scopedContext(c);
    const rawKind = c.req.param("kind");
    if (!CHANNEL_KINDS.includes(rawKind as ChannelKind)) {
      return webError(c, 400, "⚠️ **Unknown channel type.**");
    }
    const kind = rawKind as ChannelKind;
    const body = c.req.valid("json");
    const result = await runInScope(ctx.scope, () =>
      executeSetupChannelAction(ctx, { kind, channelId: body.channelId })
    );
    return c.json(plainEnvelope(ctx, result));
  })
  .put("/setup/scout-role", jsonBody(scoutRoleSchema), async (c) => {
    const ctx = scopedContext(c);
    const body = c.req.valid("json");
    const result = await runInScope(ctx.scope, () =>
      executeSetupScoutRoleAction(ctx, { roleId: body.roleId })
    );
    return c.json(plainEnvelope(ctx, result));
  })
  .post("/setup/finish", async (c) => {
    const ctx = scopedContext(c);
    const result = await runInScope(ctx.scope, () => executeSetupFinishAction(ctx));
    return c.json(plainEnvelope(ctx, result));
  });
