import { Hono, type Context } from "hono";
import { validator } from "hono/validator";
import { z } from "zod";
import { errors } from "../../actions/messages";
import { runInScope } from "../../actions/queue";
import { executeStatsAdjustAction } from "../../actions/stats-adjust.action";
import { executeStatsResetAction } from "../../actions/stats-reset.action";
import type { ActionContext, PlainActionResult } from "../../actions/types";
import {
  queryAllVillageStats,
  queryContributions,
  queryLeaderboard,
  queryPlayerStats,
  queryUserStats,
  queryVillageStats,
  queryWorlds,
} from "../../queries/stats";
import { parseCoords } from "../../utils/parse-coords";
import { resolveUsers } from "../directory";
import type { ScopedEnv } from "../env";
import { worldParam } from "./request-shared";
import { actionEnvelope, resolveMentions, webError, type ActionEnvelope } from "../result";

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


function parseTimestampParam(raw: string | undefined): { ok: true; value?: number } | { ok: false } {
  if (raw === undefined || raw === "") return { ok: true };
  if (/^\d+$/.test(raw)) {
    const ms = Number(raw);
    return Number.isFinite(ms) ? { ok: true, value: ms } : { ok: false };
  }
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? { ok: false } : { ok: true, value: ms };
}

const contributionsQuery = validator("query", (value) => ({
  from: typeof value.from === "string" ? value.from : undefined,
  to: typeof value.to === "string" ? value.to : undefined,
}));

const adjustSchema = z.object({
  coords: z.string().min(1),
  troops: z.number().int(),
  forUserId: z.string().regex(/^\d+$/).optional(),
});

const resetSchema = z.object({
  confirm: z.literal("reset"),
});

/** Defense stats (`/stats`): S/stats. */
export const scoped = new Hono<ScopedEnv>()
  .get("/stats/worlds", (c) => c.json(queryWorlds(c.var.ctx.scope)))
  .get("/stats/leaderboard", async (c) => {
    const ctx = scopedContext(c);
    const world = worldParam(c);
    if (!world) return webError(c, 400, errors.unknownWorld());
    const data = queryLeaderboard(ctx.scope, world);
    const users = await resolveUsers(
      c.var.deps.directory,
      ctx.guildId,
      data.entries.map((e) => e.userId)
    );
    return c.json({ ...data, users });
  })
  .get("/stats/users/:userId", async (c) => {
    const ctx = scopedContext(c);
    const rawId = c.req.param("userId");
    const targetId = rawId === "me" ? ctx.userId : rawId;
    if (!/^\d+$/.test(targetId)) return webError(c, 400, "⚠️ **Invalid user ID.**");
    const world = worldParam(c);
    if (!world) return webError(c, 400, errors.unknownWorld());
    const [data, member] = await Promise.all([
      queryUserStats(ctx.scope, targetId, world),
      c.var.deps.directory.member(ctx.guildId, targetId).catch(() => null),
    ]);
    return c.json({
      ...data,
      user: member
        ? { id: member.userId, username: member.username, displayName: member.displayName, avatarUrl: member.avatarUrl }
        : null,
    });
  })
  .get("/stats/players/:name", async (c) => {
    const ctx = scopedContext(c);
    const name = c.req.param("name").trim();
    if (!name) return webError(c, 400, "⚠️ **Enter a player name.**");
    const result = await queryPlayerStats(ctx.scope, name);
    if (!result.found) {
      return result.reason === "not-configured"
        ? webError(c, 400, errors.notSetUp())
        : webError(c, 404, "⚠️ **Player not found.**");
    }
    return c.json(result);
  })
  .get("/stats/villages", async (c) => {
    const ctx = scopedContext(c);
    const world = worldParam(c);
    if (!world) return webError(c, 400, errors.unknownWorld());
    return c.json(await queryAllVillageStats(ctx.scope, world));
  })
  .get("/stats/villages/:coords", async (c) => {
    const ctx = scopedContext(c);
    const coords = parseCoords(c.req.param("coords"));
    if (!coords) return webError(c, 400, errors.invalidCoords());
    const world = worldParam(c);
    if (!world) return webError(c, 400, errors.unknownWorld());
    const data = await queryVillageStats(ctx.scope, coords.x, coords.y, world);
    const users = await resolveUsers(
      c.var.deps.directory,
      ctx.guildId,
      data.contributors.map((row) => row.userId)
    );
    return c.json({ ...data, users });
  })
  .get("/stats/contributions", contributionsQuery, (c) => {
    const ctx = scopedContext(c);
    const q = c.req.valid("query");
    const from = parseTimestampParam(q.from);
    const to = parseTimestampParam(q.to);
    if (!from.ok || !to.ok) return webError(c, 400, "⚠️ **Invalid time range.** Use a timestamp or ISO date.");
    const world = worldParam(c);
    if (!world) return webError(c, 400, errors.unknownWorld());
    return c.json(queryContributions(ctx.scope, { from: from.value, to: to.value }, world));
  })
  .post("/stats/adjust", jsonBody(adjustSchema), async (c) => {
    const ctx = scopedContext(c);
    const body = c.req.valid("json");
    const result = await runInScope(ctx.scope, () =>
      executeStatsAdjustAction(ctx, {
        coords: body.coords,
        troops: body.troops,
        forUserId: body.forUserId,
      })
    );
    return c.json(actionEnvelope(ctx, result));
  })
  .post("/stats/reset", jsonBody(resetSchema), async (c) => {
    const ctx = scopedContext(c);
    const result = await runInScope(ctx.scope, () => executeStatsResetAction(ctx));
    return c.json(plainEnvelope(ctx, result));
  });
