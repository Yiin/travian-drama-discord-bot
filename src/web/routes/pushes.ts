import { Hono } from "hono";
import { z } from "zod";
import { executePushCloseAction } from "../../actions/push-close.action";
import { executePushDeleteAction } from "../../actions/push-delete.action";
import { executePushEditContributionAction } from "../../actions/push-edit-contribution.action";
import { executePushEditAction } from "../../actions/push-edit.action";
import { executePushRequestAction } from "../../actions/push-request.action";
import { executePushSentAction } from "../../actions/push-sent.action";
import { executePushStatsEditAction, executePushStatsTransferAction } from "../../actions/push-stats.action";
import { executePushTransferAction } from "../../actions/push-transfer.action";
import { validatePushConfig } from "../../actions/push-validation";
import { getPush, listPushes, PUSH_STATUSES } from "../../queries/requests";
import { getPlayerPushStats, getPushLeaderboard } from "../../services/push-stats";
import { errors } from "../../actions/messages";
import type { ScopedEnv } from "../env";
import { webError } from "../result";
import { count, countOrZero, idParam, notFound, readBody, runAction, userId, worldParam } from "./request-shared";

const accountName = z.string().trim().min(1);
const createBody = z.object({ coords: z.string().min(1), amount: count });
const sentBody = z.object({ amount: count, forUserId: userId.optional() });
const amountBody = z.object({ amount: count });
const totalBody = z.object({ amount: countOrZero });
const transferBody = z.object({ from: accountName, to: accountName });

/**
 * Pushes (`/push`): S/pushes and S/push-stats. Request mutations first check
 * the push setup, as `/push` does; the id replaces "the thread you run the
 * command in". Push stats edits are for config admins (the action checks).
 */
export const scoped = new Hono<ScopedEnv>()
  .get("/pushes", async (c) => {
    const status = z.enum(PUSH_STATUSES).catch("open").parse(c.req.query("status"));
    return c.json(await listPushes(c.var.ctx, status));
  })
  .get("/pushes/:id", async (c) => {
    const id = idParam(c);
    const push = id === null ? null : await getPush(c.var.ctx, id);
    return push ? c.json(push) : notFound(c);
  })
  .post("/pushes", async (c) => {
    const body = await readBody(c, createBody);
    if ("response" in body) return body.response;
    const ctx = c.var.ctx;
    const input = { coords: body.data.coords, resourcesNeeded: body.data.amount };
    return runAction(c, () => executePushRequestAction(ctx, input), validatePushConfig(ctx.scope));
  })
  .post("/pushes/:id/sent", async (c) => {
    const id = idParam(c);
    if (id === null) return notFound(c);
    const body = await readBody(c, sentBody);
    if ("response" in body) return body.response;
    const ctx = c.var.ctx;
    const input = { target: String(id), resources: body.data.amount, creditUserId: body.data.forUserId };
    return runAction(c, () => executePushSentAction(ctx, input), validatePushConfig(ctx.scope));
  })
  .patch("/pushes/:id", async (c) => {
    const id = idParam(c);
    if (id === null) return notFound(c);
    const body = await readBody(c, amountBody);
    if ("response" in body) return body.response;
    const ctx = c.var.ctx;
    const input = { requestId: id, resourcesNeeded: body.data.amount };
    return runAction(c, () => executePushEditAction(ctx, input), validatePushConfig(ctx.scope));
  })
  .post("/pushes/:id/close", async (c) => {
    const id = idParam(c);
    if (id === null) return notFound(c);
    const ctx = c.var.ctx;
    return runAction(c, () => executePushCloseAction(ctx, { requestId: id }, {}), validatePushConfig(ctx.scope));
  })
  .delete("/pushes/:id", async (c) => {
    const id = idParam(c);
    if (id === null) return notFound(c);
    const ctx = c.var.ctx;
    return runAction(c, () => executePushDeleteAction(ctx, { requestId: id }), validatePushConfig(ctx.scope));
  })
  .put("/pushes/:id/contributions/:account", async (c) => {
    const id = idParam(c);
    if (id === null) return notFound(c);
    const body = await readBody(c, totalBody);
    if ("response" in body) return body.response;
    const ctx = c.var.ctx;
    const input = { requestId: id, accountName: c.req.param("account"), newAmount: body.data.amount };
    return runAction(c, () => executePushEditContributionAction(ctx, input), validatePushConfig(ctx.scope));
  })
  .post("/pushes/:id/transfer", async (c) => {
    const id = idParam(c);
    if (id === null) return notFound(c);
    const body = await readBody(c, transferBody);
    if ("response" in body) return body.response;
    const ctx = c.var.ctx;
    const input = { requestId: id, fromAccount: body.data.from, toAccount: body.data.to };
    return runAction(c, () => executePushTransferAction(ctx, input), validatePushConfig(ctx.scope));
  })
  .get("/push-stats", (c) => {
    const world = worldParam(c);
    if (!world) return webError(c, 400, errors.unknownWorld());
    return c.json(getPushLeaderboard(c.var.ctx.scope, world));
  })
  .get("/push-stats/players/:name", (c) => {
    const world = worldParam(c);
    if (!world) return webError(c, 400, errors.unknownWorld());
    const stats = getPlayerPushStats(c.var.ctx.scope, c.req.param("name"), world);
    return stats ? c.json(stats) : notFound(c);
  })
  .put("/push-stats/players/:name", async (c) => {
    const body = await readBody(c, totalBody);
    if ("response" in body) return body.response;
    const ctx = c.var.ctx;
    const input = { playerName: c.req.param("name"), amount: body.data.amount };
    return runAction(c, () => executePushStatsEditAction(ctx, input));
  })
  .post("/push-stats/transfer", async (c) => {
    const body = await readBody(c, transferBody);
    if ("response" in body) return body.response;
    const ctx = c.var.ctx;
    return runAction(c, () => executePushStatsTransferAction(ctx, body.data));
  });
