import { serve, type ServerType } from "@hono/node-server";
import type { Client } from "discord.js";
import { createWebApp, type WebAppOptions } from "./app";
import { DiscordMemberDirectory } from "./directory";

export const DEFAULT_PORT = 3000;

/**
 * Starts the web server on `PORT` (default 3000) in the bot process (design D1).
 * It answers 503 until the Discord client is ready. A failure to listen is
 * logged and never stops the bot.
 */
export function startWebServer(client: Client, options: Partial<WebAppOptions> = {}): ServerType {
  const app = createWebApp({ client, directory: new DiscordMemberDirectory(client), ...options });
  const port = Number(process.env.PORT) || DEFAULT_PORT;
  const server = serve({ fetch: app.fetch, port }, (info) => console.log(`[web] listening on port ${info.port}`));
  server.on("error", (error) => console.error("[web] server error:", error.message));
  return server;
}
