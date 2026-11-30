import { randomBytes, timingSafeEqual } from "crypto";
import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import type { WebEnv } from "./env";
import { createSession, deleteSession, SESSION_COOKIE, SESSION_DAYS, type WebSession } from "./session";
import { webError, webErrors } from "./result";

export const OAUTH_COOKIE = "__Host-drama_oauth";
const OAUTH_MINUTES = 10;
const DISCORD_API = "https://discord.com/api/v10";

const cookieBase = { httpOnly: true, secure: true, sameSite: "Lax", path: "/" } as const;

export function setSessionCookie(c: Context, session: WebSession): void {
  setCookie(c, SESSION_COOKIE, session.id, { ...cookieBase, maxAge: SESSION_DAYS * 24 * 60 * 60 });
}

/** Only a same-site path: `/g/1/main`, never `//evil.com` or `https://…`. */
export function safeNext(next: string | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return "/";
  return next;
}

function baseUrl(c: Context<WebEnv>): string {
  return c.var.deps.config.baseUrl ?? new URL(c.req.url).origin;
}

function clientId(c: Context<WebEnv>): string | undefined {
  return c.var.deps.config.clientId ?? c.var.deps.client.application?.id ?? c.var.deps.client.user?.id;
}

function sameState(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function readOauthCookie(c: Context): { state: string; next: string } | null {
  const raw = getCookie(c, OAUTH_COOKIE);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf-8"));
    return typeof parsed.state === "string" && typeof parsed.next === "string" ? parsed : null;
  } catch {
    return null;
  }
}

const discordUser = z.object({ id: z.string(), username: z.string(), global_name: z.string().nullish(), avatar: z.string().nullish() });

/** Code for a user, through Discord's token and `/users/@me` endpoints. The access token is dropped here. */
async function fetchDiscordUser(c: Context<WebEnv>, code: string, id: string, secret: string) {
  const tokenResponse = await fetch(`${DISCORD_API}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: id,
      client_secret: secret,
      grant_type: "authorization_code",
      code,
      redirect_uri: `${baseUrl(c)}/auth/callback`,
    }),
  });
  if (!tokenResponse.ok) throw new Error(`token exchange failed: ${tokenResponse.status}`);
  const { access_token } = z.object({ access_token: z.string() }).parse(await tokenResponse.json());
  const userResponse = await fetch(`${DISCORD_API}/users/@me`, { headers: { Authorization: `Bearer ${access_token}` } });
  if (!userResponse.ok) throw new Error(`users/@me failed: ${userResponse.status}`);
  return discordUser.parse(await userResponse.json());
}

function signIn(c: Context<WebEnv>, user: { id: string; username: string; avatar: string | null }, next: string) {
  const session = createSession(user, c.var.deps.now());
  setSessionCookie(c, session);
  return c.redirect(next, 302);
}

/** `/auth/*`: Discord sign-in (identify scope only), sign-out and the dev login (design D5, D6, D11). */
export const authRoutes = new Hono<WebEnv>()
  .get("/login", (c) => {
    const { clientSecret } = c.var.deps.config;
    const id = clientId(c);
    if (!clientSecret || !id) return c.text(webErrors.signInNotConfigured, 503);
    const state = randomBytes(24).toString("base64url");
    const next = safeNext(c.req.query("next"));
    setCookie(c, OAUTH_COOKIE, Buffer.from(JSON.stringify({ state, next })).toString("base64url"), {
      ...cookieBase,
      maxAge: OAUTH_MINUTES * 60,
    });
    const url = new URL("https://discord.com/oauth2/authorize");
    url.search = new URLSearchParams({
      client_id: id,
      response_type: "code",
      scope: "identify",
      redirect_uri: `${baseUrl(c)}/auth/callback`,
      state,
      prompt: "none",
    }).toString();
    return c.redirect(url.toString(), 302);
  })
  .get("/callback", async (c) => {
    const { clientSecret } = c.var.deps.config;
    const id = clientId(c);
    if (!clientSecret || !id) return c.text(webErrors.signInNotConfigured, 503);
    const saved = readOauthCookie(c);
    deleteCookie(c, OAUTH_COOKIE, cookieBase);
    const state = c.req.query("state");
    const code = c.req.query("code");
    if (!saved || !state || !sameState(saved.state, state)) return c.text(webErrors.signInFailed, 400);
    // The user pressed Cancel on Discord's screen.
    if (!code) return c.redirect("/", 302);
    try {
      const user = await fetchDiscordUser(c, code, id, clientSecret);
      return signIn(c, { id: user.id, username: user.global_name ?? user.username, avatar: user.avatar ?? null }, saved.next);
    } catch (error) {
      console.error("[web] Discord sign-in failed:", (error as Error).message);
      return c.text(webErrors.signInFailed, 502);
    }
  })
  .post("/logout", (c) => {
    const session = c.var.session;
    if (session) deleteSession(session.id);
    deleteCookie(c, SESSION_COOKIE, cookieBase);
    return c.body(null, 204);
  })
  .post("/dev-login", async (c) => {
    if (!c.var.deps.config.devLogin) return c.notFound();
    const body = z
      .object({ userId: z.string().regex(/^\d+$/), username: z.string().min(1).max(64).optional() })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return webError(c, 400, "⚠️ **Bad request.** Send `{ userId }`.");
    const { userId } = body.data;
    let username = body.data.username;
    for (const guildId of c.var.deps.client.guilds.cache.keys()) {
      if (username) break;
      username = (await c.var.deps.directory.member(guildId, userId))?.username;
    }
    username ??= `user${userId}`;
    const session = createSession({ id: userId, username, avatar: null }, c.var.deps.now());
    setSessionCookie(c, session);
    return c.json({ ok: true as const, userId });
  });
