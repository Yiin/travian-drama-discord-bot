import { ChannelType } from "discord.js";
import { Hono, type Context } from "hono";
import { validator } from "hono/validator";
import { z } from "zod";
import { errors } from "../../actions/messages";
import { checkCommandDefault, checkConfigAdmin } from "../../actions/permissions";
import { runInScope } from "../../actions/queue";
import {
  executeReminderAddAction,
  executeReminderDeleteAction,
  formatInterval,
} from "../../actions/reminder.action";
import type { ActionContext, PlainActionResult } from "../../actions/types";
import { mainScope } from "../../config/scope";
import { getNextFireTime, getRemindersForGuild } from "../../services/reminder-scheduler";
import { contextFromMember } from "../context";
import type { GuildEnv } from "../env";
import { actionEnvelope, resolveMentions, webError, type ActionEnvelope } from "../result";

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

const reminderAddSchema = z.object({
  text: z.string().min(1).max(2000),
  every: z.number().int().min(1).max(1440),
  from: z.string(),
  to: z.string(),
  channelId: z.string().regex(/^\d+$/),
});

/** Reminders (`/reminder`): G/reminders. */
export const guild = new Hono<GuildEnv>()
  .get("/reminders", (c) => {
    const ctx = guildContext(c);
    const denied = checkConfigAdmin(ctx) ?? checkCommandDefault(ctx, "reminder");
    if (denied) return webError(c, 403, denied);
    const guildObj = c.var.deps.client.guilds.cache.get(ctx.guildId);
    const reminders = getRemindersForGuild(ctx.guildId).map((r) => {
      const ch = guildObj?.channels.cache.get(r.channelId);
      return {
        id: r.id,
        guildId: r.guildId,
        channelId: r.channelId,
        channelName: ch && "name" in ch ? ch.name : null,
        creatorId: r.creatorId,
        text: r.text,
        intervalMinutes: r.intervalMinutes,
        intervalLabel: formatInterval(r.intervalMinutes),
        fromTime: r.fromTime,
        toTime: r.toTime,
        createdAt: r.createdAt,
        lastFiredAt: r.lastFiredAt ?? null,
        nextFireAt: getNextFireTime(r),
      };
    });
    return c.json({ reminders });
  })
  .post("/reminders", jsonBody(reminderAddSchema), async (c) => {
    const ctx = guildContext(c);
    const body = c.req.valid("json");
    const denied = checkConfigAdmin(ctx) ?? checkCommandDefault(ctx, "reminder");
    if (denied) return c.json(plainEnvelope(ctx, { success: false, error: denied }));

    const guildObj = c.var.deps.client.guilds.cache.get(ctx.guildId);
    if (guildObj) {
      const ch = guildObj.channels.cache.get(body.channelId);
      if (!ch || ch.type !== ChannelType.GuildText) {
        return c.json(plainEnvelope(ctx, { success: false, error: errors.notTextChannel() }));
      }
    }

    const result = await runInScope(ctx.scope, () =>
      executeReminderAddAction(ctx, {
        channelId: body.channelId,
        text: body.text,
        intervalMinutes: body.every,
        fromTime: body.from,
        toTime: body.to,
      })
    );
    return c.json(plainEnvelope(ctx, result));
  })
  .delete("/reminders/:id", async (c) => {
    const ctx = guildContext(c);
    const rawId = c.req.param("id");
    if (!/^\d+$/.test(rawId)) return webError(c, 400, "⚠️ **Invalid reminder ID.**");
    const id = Number(rawId);
    const result = await runInScope(ctx.scope, () => executeReminderDeleteAction(ctx, { id }));
    return c.json(plainEnvelope(ctx, result));
  });
