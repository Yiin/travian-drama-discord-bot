import { Hono } from "hono";
import { z } from "zod";
import { executeUndoAction } from "../../actions/undo.action";
import { getHistory, getOverview, HISTORY_LIMIT } from "../../queries/requests";
import type { ScopedEnv } from "../env";
import { resolveMentions } from "../result";
import { idParam, notFound, runAction, serverKeySet } from "./request-shared";

const limit = z.coerce.number().int().min(1).max(HISTORY_LIMIT).catch(HISTORY_LIMIT);

/** Undo and history (`/undo`): S/history, plus the S/overview dashboard. */
export const scoped = new Hono<ScopedEnv>()
  .get("/history", (c) => c.json(getHistory(c.var.ctx, limit.parse(c.req.query("limit")))))
  .post("/history/:actionId/undo", async (c) => {
    const actionId = idParam(c, "actionId");
    if (actionId === null) return notFound(c);
    const ctx = c.var.ctx;
    return runAction(c, () => executeUndoAction(ctx, { actionId }), serverKeySet(c));
  })
  .get("/overview", async (c) => {
    const ctx = c.var.ctx;
    const overview = await getOverview(ctx);
    // Every user the page names: requesters, sitters and the actors in the activity rows.
    const texts = [
      ...overview.stack.map((r) => `<@${r.requesterId}>`),
      ...(overview.myAccount?.sitters ?? []).map((s) => `<@${s.userId}>`),
      ...overview.activity.flatMap((row) => [`<@${row.userId}>`, row.description]),
    ];
    return c.json({ ...overview, mentions: resolveMentions(ctx.client, ctx.guildId, texts) });
  });
