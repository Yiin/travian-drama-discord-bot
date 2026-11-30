import type { Client } from "discord.js";
import type { DirectoryMember, MemberDirectory } from "./directory";
import type { ActionContext } from "../actions/types";
import type { WebSession } from "./session";
import type { EventHub } from "./events";

/** Settings read from the environment once, at app creation. */
export interface WebConfig {
  /** `WEB_BASE_URL`, e.g. `https://drama.yiin.lt`. Unset: the request's own origin. */
  baseUrl?: string;
  /** `DISCORD_CLIENT_ID`. Unset: the bot's own application ID. */
  clientId?: string;
  /** `DISCORD_CLIENT_SECRET`. Unset: sign-in says it is not configured yet. */
  clientSecret?: string;
  /** `WEB_DEV_LOGIN=1` and `NODE_ENV !== "production"` (design D11). */
  devLogin: boolean;
  /** Built SPA (`web/dist`). */
  staticRoot: string;
}

export interface WebDeps {
  client: Client;
  directory: MemberDirectory;
  now: () => number;
  config: WebConfig;
  /** True once the Discord client is ready. Until then every request gets 503. */
  isReady: () => boolean;
  hub: EventHub;
}

/** Every request. `session` is set when the cookie names a live session. */
export interface WebEnv {
  Variables: { deps: WebDeps; session?: WebSession };
}

/** `/api/*`: a session is required. */
export interface SessionEnv {
  Variables: { deps: WebDeps; session: WebSession };
}

/** `G` routes, `/api/g/:guildId/*`: the user is a member of that guild. */
export interface GuildEnv {
  Variables: { deps: WebDeps; session: WebSession; member: DirectoryMember };
}

/** `S` routes, `/api/g/:guildId/:confed/*`: the user may see that confed; `ctx` goes to the actions. */
export interface ScopedEnv {
  Variables: { deps: WebDeps; session: WebSession; member: DirectoryMember; ctx: ActionContext };
}
