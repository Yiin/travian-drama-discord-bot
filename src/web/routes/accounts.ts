import { Hono } from "hono";
import type { GuildEnv } from "../env";

/**
 * Accounts and sitters (`/account`, `/sitter`): G/accounts, G/sitters.
 * Define routes as one chain (`new Hono<…>().get(…).post(…)`) so their types reach `AppType`.
 * Paths are relative to the mount point and carry the area name, e.g. `.get("/stack", …)`.
 */
export const guild = new Hono<GuildEnv>();
