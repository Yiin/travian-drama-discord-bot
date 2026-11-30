import { Hono } from "hono";
import { z } from "zod";
import { executeDefCallCloseAction } from "../../actions/def-call-close.action";
import { executeDefCallEditAction } from "../../actions/def-call-edit.action";
import { executeDefCallRequestAction } from "../../actions/def-call-request.action";
import { executeDefCallSentAction } from "../../actions/def-call-sent.action";
import { DEF_CALL_STATUSES, getDefCall, listDefCalls } from "../../queries/requests";
import type { ScopedEnv } from "../env";
import { count, countOrZero, idParam, notFound, readBody, runAction, userId } from "./request-shared";

const createBody = z.object({
  coords: z.string().min(1),
  /** Landing time in server time, parsed by the action like the `/def request` option. */
  landing: z.string().min(1),
  note: z.string().max(200).optional(),
  limit: count.optional(),
});
const sentBody = z.object({ troops: count, forUserId: userId.optional() });
const contributionBody = z.object({ troops: countOrZero, forUserId: userId.optional() });

/** Def calls (`/def`): S/def-calls. The id replaces "the thread you run the command in". */
export const scoped = new Hono<ScopedEnv>()
  .get("/def-calls", async (c) => {
    const status = z.enum(DEF_CALL_STATUSES).catch("open").parse(c.req.query("status"));
    return c.json(await listDefCalls(c.var.ctx, status));
  })
  .get("/def-calls/:id", async (c) => {
    const id = idParam(c);
    const call = id === null ? null : await getDefCall(c.var.ctx, id);
    return call ? c.json(call) : notFound(c);
  })
  .post("/def-calls", async (c) => {
    const body = await readBody(c, createBody);
    if ("response" in body) return body.response;
    const { coords, landing, note, limit } = body.data;
    const ctx = c.var.ctx;
    return runAction(c, () => executeDefCallRequestAction(ctx, { coords, landing, comment: note, troopsNeeded: limit }));
  })
  .post("/def-calls/:id/sent", async (c) => {
    const id = idParam(c);
    if (id === null) return notFound(c);
    const body = await readBody(c, sentBody);
    if ("response" in body) return body.response;
    const ctx = c.var.ctx;
    const input = { requestId: id, troops: body.data.troops, creditUserId: body.data.forUserId };
    return runAction(c, () => executeDefCallSentAction(ctx, input));
  })
  .put("/def-calls/:id/contributions", async (c) => {
    const id = idParam(c);
    if (id === null) return notFound(c);
    const body = await readBody(c, contributionBody);
    if ("response" in body) return body.response;
    const ctx = c.var.ctx;
    const input = { requestId: id, troops: body.data.troops, creditUserId: body.data.forUserId };
    return runAction(c, () => executeDefCallEditAction(ctx, input));
  })
  .post("/def-calls/:id/close", async (c) => {
    const id = idParam(c);
    if (id === null) return notFound(c);
    const ctx = c.var.ctx;
    return runAction(c, () => executeDefCallCloseAction(ctx, { requestId: id }, {}));
  });
