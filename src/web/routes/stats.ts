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
} from "../../queries/stats";
import { parseCoords } from "../../utils/parse-coords";
import type { MemberDirectory } from "../directory";
import type { ScopedEnv } from "../env";
import { actionEnvelope, resolveMentions, webError, type ActionEnvelope } from "../result";

interface UserSummary {
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

const MAX_RESOLVED_USERS = 100;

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
  .get("/stats/leaderboard", async (c) => {
    const ctx = scopedContext(c);
    const data = queryLeaderboard(ctx.scope);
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
    const [data, member] = await Promise.all([
      queryUserStats(ctx.scope, targetId),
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
    return c.json(await queryAllVillageStats(ctx.scope));
  })
  .get("/stats/villages/:coords", async (c) => {
    const ctx = scopedContext(c);
    const coords = parseCoords(c.req.param("coords"));
    if (!coords) return webError(c, 400, errors.invalidCoords());
    const data = await queryVillageStats(ctx.scope, coords.x, coords.y);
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
    return c.json(queryContributions(ctx.scope, { from: from.value, to: to.value }));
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
