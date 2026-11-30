import { Hono } from "hono";
import type { GuildEnv, ScopedEnv } from "../env";

/**
 * Setup, confeds and permissions: G/setup, G/confeds, G/permissions, S/setup.
 * Define routes as one chain (`new Hono<…>().get(…).post(…)`) so their types reach `AppType`.
 * Paths are relative to the mount point and carry the area name, e.g. `.get("/stack", …)`.
 */
export const scoped = new Hono<ScopedEnv>();
export const guild = new Hono<GuildEnv>();
