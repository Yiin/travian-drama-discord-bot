import { Hono } from "hono";
import type { ScopedEnv } from "../env";

/**
 * Pushes (`/push`): S/pushes, S/push-stats.
 * Define routes as one chain (`new Hono<…>().get(…).post(…)`) so their types reach `AppType`.
 * Paths are relative to the mount point and carry the area name, e.g. `.get("/stack", …)`.
 */
export const scoped = new Hono<ScopedEnv>();
