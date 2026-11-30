import { Hono } from "hono";
import type { ScopedEnv } from "../env";

/**
 * Undo, history and the server home: S/history, S/overview.
 * Define routes as one chain (`new Hono<…>().get(…).post(…)`) so their types reach `AppType`.
 * Paths are relative to the mount point and carry the area name, e.g. `.get("/stack", …)`.
 */
export const scoped = new Hono<ScopedEnv>();
