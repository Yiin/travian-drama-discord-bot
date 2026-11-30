import { Hono } from "hono";
import { z } from "zod";
import { executeScoutGoingAction, executeScoutRequestAction, executeScoutResultAction } from "../../actions/scout.action";
import { listScouts, SCOUT_STATUSES } from "../../queries/requests";
import type { ScopedEnv } from "../env";
import { idParam, notFound, readBody, runAction, serverKeySet } from "./request-shared";

const createBody = z.object({ coords: z.string().min(1), note: z.string().min(1).max(200) });
/** Landing time in server time, as typed in the "I'm going" modal. */
const goingBody = z.object({ time: z.string().trim().min(1).max(100) });
const resultBody = z.object({ link: z.string().trim().min(1).max(500) });

/** Scouts (`/scout`): S/scouts. */
export const scoped = new Hono<ScopedEnv>()
  .get("/scouts", async (c) => {
    const status = z.enum(SCOUT_STATUSES).catch("open").parse(c.req.query("status"));
    return c.json(await listScouts(c.var.ctx, status));
  })
  .post("/scouts", async (c) => {
    const body = await readBody(c, createBody);
    if ("response" in body) return body.response;
    const ctx = c.var.ctx;
    return runAction(c, () => executeScoutRequestAction(ctx, body.data), serverKeySet(c));
  })
  .put("/scouts/:id/going", async (c) => {
    const id = idParam(c);
    if (id === null) return notFound(c);
    const body = await readBody(c, goingBody);
    if ("response" in body) return body.response;
    const ctx = c.var.ctx;
    const input = { scoutId: id, time: body.data.time, displayName: c.var.member.displayName };
    return runAction(c, () => executeScoutGoingAction(ctx, input));
  })
  .post("/scouts/:id/result", async (c) => {
    const id = idParam(c);
    if (id === null) return notFound(c);
    const body = await readBody(c, resultBody);
    if ("response" in body) return body.response;
    const ctx = c.var.ctx;
    return runAction(c, () => executeScoutResultAction(ctx, { scoutId: id, link: body.data.link }), serverKeySet(c));
  });
