import type { Context } from "hono";
import { z } from "zod";
import { errors } from "../../actions/messages";
import { runInScope } from "../../actions/queue";
import type { ActionSuccess, PlainActionResult } from "../../actions/types";
import { resolveWorld } from "../../services/worlds";
import { parseTroopCount } from "../../utils/parse-number";
import type { ScopedEnv } from "../env";
import { actionEnvelope, webError, webErrors } from "../result";

/** Shared pieces of the request routes (stack, def calls, pushes, scouts, history). */

type ScopedContext = Context<ScopedEnv>;

/** A troop or resource count: a number, or text the Discord modals accept ("1,000"). At least 1. */
export const count = z.union([z.number(), z.string()]).transform((value, ctx) => {
  const parsed = typeof value === "number" ? (Number.isInteger(value) && value >= 1 ? value : null) : parseTroopCount(value);
  if (parsed === null) {
    ctx.addIssue({ code: "custom", message: "Enter a whole number of at least 1." });
    return z.NEVER;
  }
  return parsed;
});

/** The `?world=` id of a stats read, or the scope's current world when absent. Null when the id names no world. */
export function worldParam(c: ScopedContext): string | null {
  return resolveWorld(c.var.ctx.scope, c.req.query("world"))?.id ?? null;
}

/** Like `count`, but 0 is allowed too (set a total back to nothing). */
export const countOrZero = z.union([z.literal(0), z.literal("0"), count]).transform((value) => Number(value));

/** A Discord user ID (`for` on the slash commands). */
export const userId = z.string().regex(/^\d{5,25}$/, "Pick a member.");

/** The `:id` path parameter as a request id, or null when it is not one. */
export function idParam(c: ScopedContext, name = "id"): number | null {
  const raw = c.req.param(name) ?? "";
  return /^\d{1,9}$/.test(raw) ? Number(raw) : null;
}

/** 404 for an id that is not a number. */
export function notFound(c: ScopedContext) {
  return webError(c, 404, webErrors.notFound);
}

/** The JSON body checked against `schema`, or a 400 response naming the bad fields. */
export async function readBody<T extends z.ZodType>(
  c: ScopedContext,
  schema: T
): Promise<{ data: z.output<T> } | { response: Response }> {
  const body = await c.req.json().catch(() => undefined);
  const parsed = schema.safeParse(body ?? {});
  if (parsed.success) return { data: parsed.data };
  return {
    response: c.json({ ok: false as const, error: webErrors.badBody, issues: z.flattenError(parsed.error).fieldErrors }, 400),
  };
}

/** A config check that runs before the action, as on the slash command (`validateDefenseConfig`, `validatePushConfig`). */
export type Preflight = { valid: true } | { valid: false; error: string };

/**
 * Run the action in the scope queue and answer with the mutation envelope,
 * after the same pre-check the slash command makes.
 */
export async function runAction(
  c: ScopedContext,
  fn: () => Promise<ActionSuccess | PlainActionResult> | ActionSuccess | PlainActionResult,
  preflight?: Preflight
) {
  const ctx = c.var.ctx;
  if (preflight && !preflight.valid) return c.json(actionEnvelope(ctx, { success: false, error: preflight.error }));
  const result = await runInScope(ctx.scope, fn);
  return c.json(actionEnvelope(ctx, result));
}

/** The server-key check `/scout` and `/undo` make before they run. */
export function serverKeySet(c: ScopedContext): Preflight {
  return c.var.ctx.config.serverKey ? { valid: true } : { valid: false, error: errors.notSetUp() };
}
