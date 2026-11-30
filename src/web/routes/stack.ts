import { Hono } from "hono";
import { z } from "zod";
import { executeDeleteDefAction } from "../../actions/deletedef.action";
import { executeMoveAction } from "../../actions/move.action";
import { executeSentAction } from "../../actions/sent.action";
import { executeStackPanelRefreshAction } from "../../actions/stack-panel.action";
import { executeStackAction } from "../../actions/stack.action";
import { executeUpdateDefAction } from "../../actions/updatedef.action";
import { validateDefenseConfig } from "../../actions/validation";
import { getStackQueue } from "../../queries/requests";
import type { ScopedEnv } from "../env";
import { count, countOrZero, idParam, notFound, readBody, runAction, userId } from "./request-shared";

const NOTE_MAX = 100;

const createBody = z.object({ coords: z.string().min(1), troopsNeeded: count, note: z.string().max(NOTE_MAX).optional() });
const sentBody = z.object({ troops: count, forUserId: userId.optional() });
const editBody = z
  .object({ troopsSent: countOrZero.optional(), troopsNeeded: count.optional(), note: z.string().max(NOTE_MAX).optional() })
  .refine((b) => b.troopsSent !== undefined || b.troopsNeeded !== undefined || b.note !== undefined, "Change at least one field.");
const moveBody = z.object({ position: count });

/** Stack queue (`/stack`): S/stack. Every mutation first checks the stack setup, as `/stack` does. */
export const scoped = new Hono<ScopedEnv>()
  .get("/stack", async (c) => c.json(await getStackQueue(c.var.ctx)))
  .post("/stack", async (c) => {
    const body = await readBody(c, createBody);
    if ("response" in body) return body.response;
    const { coords, troopsNeeded, note } = body.data;
    const ctx = c.var.ctx;
    return runAction(c, () => executeStackAction(ctx, { coords, troopsNeeded, message: note ?? "" }), validateDefenseConfig(ctx.scope));
  })
  .post("/stack/panel", (c) => {
    const ctx = c.var.ctx;
    return runAction(c, () => executeStackPanelRefreshAction(ctx), validateDefenseConfig(ctx.scope));
  })
  .post("/stack/:id/sent", async (c) => {
    const id = idParam(c);
    if (id === null) return notFound(c);
    const body = await readBody(c, sentBody);
    if ("response" in body) return body.response;
    const ctx = c.var.ctx;
    const input = { target: String(id), troops: body.data.troops, creditUserId: body.data.forUserId ?? ctx.userId };
    return runAction(c, () => executeSentAction(ctx, input), validateDefenseConfig(ctx.scope));
  })
  .patch("/stack/:id", async (c) => {
    const id = idParam(c);
    if (id === null) return notFound(c);
    const body = await readBody(c, editBody);
    if ("response" in body) return body.response;
    const ctx = c.var.ctx;
    const { troopsSent, troopsNeeded, note } = body.data;
    return runAction(
      c,
      () => executeUpdateDefAction(ctx, { requestId: id, troopsSent, troopsNeeded, message: note }),
      validateDefenseConfig(ctx.scope)
    );
  })
  .delete("/stack/:id", async (c) => {
    const id = idParam(c);
    if (id === null) return notFound(c);
    const ctx = c.var.ctx;
    return runAction(c, () => executeDeleteDefAction(ctx, { requestId: id }), validateDefenseConfig(ctx.scope));
  })
  .post("/stack/:id/move", async (c) => {
    const id = idParam(c);
    if (id === null) return notFound(c);
    const body = await readBody(c, moveBody);
    if ("response" in body) return body.response;
    const ctx = c.var.ctx;
    return runAction(
      c,
      () => executeMoveAction(ctx, { requestId: id, toPosition: body.data.position }),
      validateDefenseConfig(ctx.scope)
    );
  });
