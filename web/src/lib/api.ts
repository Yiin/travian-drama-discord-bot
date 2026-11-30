import { hc, type InferResponseType } from "hono/client";
import type { AppType } from "@server/web/app";
import type { ActionEnvelope, ErrorFix, Mentions } from "@server/web/result";

export type { ActionEnvelope, ErrorFix, Mentions };

/**
 * Typed client for every route the server defines (`hc<AppType>`, design D4).
 * Use it where a route exists. For routes another lane has not built yet, use
 * `apiGet` / `apiSend` with a local type and switch to `rpc` once it lands.
 */
export const rpc = hc<AppType>("/", { init: { credentials: "same-origin" } });

export type SessionUser = InferResponseType<typeof rpc.api.me.$get, 200>;
export type GuildSummary = InferResponseType<typeof rpc.api.me.guilds.$get, 200>[number];
export type PermissionHints = InferResponseType<(typeof rpc.api.g)[":guildId"][":confed"]["me"]["$get"], 200>;

/** A failed API call: HTTP status plus the server's own error text (Discord markdown). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function parse<T>(res: Response): Promise<T> {
  const type = res.headers.get("content-type") ?? "";
  const body = type.includes("application/json") ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    const error = body && typeof body === "object" && "error" in body ? String(body.error) : `⚠️ **Request failed (${res.status}).** Try again.`;
    throw new ApiError(res.status, error);
  }
  return body as T;
}

/** Throws `ApiError` on a non-2xx answer; returns the JSON body otherwise. */
export async function unwrap<T>(promise: Promise<{ ok: boolean; status: number; json(): Promise<T> } & Response>): Promise<T> {
  return parse<T>(await promise);
}

export async function apiGet<T>(path: string): Promise<T> {
  return parse<T>(await fetch(path, { credentials: "same-origin", headers: { accept: "application/json" } }));
}

export async function apiSend<T = ActionEnvelope>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return parse<T>(res);
}

/** `/api/g/:guildId` (guild-wide routes, `G` in the design). */
export const guildPath = (guildId: string) => `/api/g/${guildId}`;
/** `/api/g/:guildId/:confed` (scoped routes, `S` in the design). */
export const scopePath = (guildId: string, confed: string) => `/api/g/${guildId}/${confed}`;

export const MAIN_CONFED = "main";
