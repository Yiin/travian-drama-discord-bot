import fs from "fs";
import path from "path";
import { Hono, type MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import { secureHeaders } from "hono/secure-headers";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Client } from "discord.js";
import { db } from "../db";
import { authRoutes, setSessionCookie } from "./auth";
import { buildWebActionContext } from "./context";
import type { MemberDirectory } from "./directory";
import type { GuildEnv, ScopedEnv, SessionEnv, WebConfig, WebDeps, WebEnv } from "./env";
import { EventHub } from "./events";
import { webError, webErrors } from "./result";
import { getSession, SESSION_COOKIE } from "./session";
import * as me from "./routes/me";
import * as stack from "./routes/stack";
import * as defCalls from "./routes/def-calls";
import * as pushes from "./routes/pushes";
import * as scouts from "./routes/scouts";
import * as stats from "./routes/stats";
import * as history from "./routes/history";
import * as accounts from "./routes/accounts";
import * as lookup from "./routes/lookup";
import * as setup from "./routes/setup";
import * as reminders from "./routes/reminders";

export interface WebAppOptions {
  client: Client;
  directory: MemberDirectory;
  now?: () => number;
  /** Defaults to `client.isReady()`. */
  isReady?: () => boolean;
  /** Defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
  /** Defaults to a new `EventHub`. */
  hub?: EventHub;
}

export function webConfigFromEnv(env: NodeJS.ProcessEnv): WebConfig {
  return {
    baseUrl: env.WEB_BASE_URL ? new URL(env.WEB_BASE_URL).origin : undefined,
    clientId: env.DISCORD_CLIENT_ID || undefined,
    clientSecret: env.DISCORD_CLIENT_SECRET || undefined,
    devLogin: env.WEB_DEV_LOGIN === "1" && env.NODE_ENV !== "production",
    staticRoot: path.resolve(env.WEB_STATIC_DIR ?? "web/dist"),
  };
}

const SAFE_METHOD = /^(GET|HEAD|OPTIONS)$/;

/**
 * Every mutation must come from this site (design D6). Hono's `csrf()` only
 * looks at form posts; the API takes JSON, so this checks every method.
 */
const sameOrigin: MiddlewareHandler<WebEnv> = async (c, next) => {
  if (SAFE_METHOD.test(c.req.method)) return next();
  const allowed = c.var.deps.config.baseUrl ?? new URL(c.req.url).origin;
  const origin = c.req.header("origin");
  const ok = origin ? origin === allowed : c.req.header("sec-fetch-site") === "same-origin";
  if (!ok) return webError(c, 403, webErrors.badOrigin);
  return next();
};

const loadSession: MiddlewareHandler<WebEnv> = async (c, next) => {
  const id = getCookie(c, SESSION_COOKIE);
  const found = id ? getSession(id, c.var.deps.now()) : null;
  if (found) {
    c.set("session", found.session);
    if (found.refreshed) setSessionCookie(c, found.session);
  }
  return next();
};

const requireSession: MiddlewareHandler<SessionEnv> = async (c, next) => {
  if (!c.var.session) return webError(c, 401, webErrors.signIn);
  return next();
};

const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 60;

/** At most 60 mutations per user per minute. Reads are not limited. */
function mutationRateLimit(): MiddlewareHandler<SessionEnv> {
  const windows = new Map<string, { start: number; count: number }>();
  return async (c, next) => {
    if (SAFE_METHOD.test(c.req.method)) return next();
    const now = c.var.deps.now();
    const userId = c.var.session.userId;
    let window = windows.get(userId);
    if (!window || now - window.start >= RATE_WINDOW_MS) {
      for (const [id, w] of windows) if (now - w.start >= RATE_WINDOW_MS) windows.delete(id);
      windows.set(userId, (window = { start: now, count: 0 }));
    }
    if (++window.count > RATE_LIMIT) return webError(c, 429, webErrors.tooMany);
    return next();
  };
}

const guildMember: MiddlewareHandler<GuildEnv> = async (c, next) => {
  const { deps, session } = c.var;
  const member = await deps.directory.member(c.req.param("guildId") ?? "", session.userId);
  if (!member) return webError(c, 404, webErrors.notFound);
  c.set("member", member);
  return next();
};

const scopeContext: MiddlewareHandler<ScopedEnv> = async (c, next) => {
  const { deps, session } = c.var;
  const ctx = await buildWebActionContext(deps, session.userId, c.req.param("guildId") ?? "", c.req.param("confed") ?? "");
  if (!ctx) return webError(c, 404, webErrors.notFound);
  c.set("ctx", ctx);
  return next();
};

/**
 * The web server (design D1, D4). Route modules in `./routes` fill in the API;
 * this file only wires them.
 *
 * Order matters: guild-wide (`G`) routes are registered before the scope
 * middleware, so `/api/g/1/accounts` is answered by its `G` handler and never
 * read as a confed named `accounts`.
 */
export function createWebApp(options: WebAppOptions) {
  const deps: WebDeps = {
    client: options.client,
    directory: options.directory,
    now: options.now ?? Date.now,
    config: webConfigFromEnv(options.env ?? process.env),
    isReady: options.isReady ?? (() => options.client.isReady()),
    hub: options.hub ?? new EventHub(),
  };

  const scopedApi = new Hono<ScopedEnv>()
    .use(scopeContext)
    .route("/", me.scoped)
    .route("/", stack.scoped)
    .route("/", defCalls.scoped)
    .route("/", pushes.scoped)
    .route("/", scouts.scoped)
    .route("/", stats.scoped)
    .route("/", history.scoped)
    .route("/", setup.scoped);

  const guildApi = new Hono<GuildEnv>()
    .use(guildMember)
    .route("/", me.guild)
    .route("/", accounts.guild)
    .route("/", lookup.guild)
    .route("/", setup.guild)
    .route("/", reminders.guild)
    .route("/:confed", scopedApi);

  const api = new Hono<SessionEnv>()
    .use(requireSession)
    .use(mutationRateLimit())
    .route("/", me.api)
    .route("/g/:guildId", guildApi);

  const app = new Hono<WebEnv>()
    .use(secureHeaders())
    .use(async (c, next) => {
      c.set("deps", deps);
      return next();
    })
    .get("/healthz", (c) => {
      let dbOpen = false;
      try {
        db().prepare("SELECT 1").get();
        dbOpen = true;
      } catch {
        dbOpen = false;
      }
      const discord = deps.isReady();
      return c.json({ ok: dbOpen && discord, db: dbOpen, discord }, dbOpen && discord ? 200 : 503);
    })
    .use(async (c, next) => (deps.isReady() ? next() : webError(c, 503, webErrors.notReady)))
    .use(sameOrigin)
    .use(loadSession)
    .route("/auth", authRoutes)
    .route("/api", api);

  app.all("/api/*", (c) => webError(c, 404, webErrors.notFound));
  if (fs.existsSync(deps.config.staticRoot)) {
    app.use("*", serveStatic({ root: path.relative(process.cwd(), deps.config.staticRoot) || "." }));
  }
  // SPA fallback: any other GET is a client-side route.
  app.get("*", (c) => {
    const index = path.join(deps.config.staticRoot, "index.html");
    if (!fs.existsSync(index)) return c.text("The web app is not built. Run the web build first.", 404);
    return c.html(fs.readFileSync(index, "utf-8"));
  });

  return app;
}

/** The typed API for the Hono RPC client (`hc<AppType>`). */
export type AppType = ReturnType<typeof createWebApp>;
