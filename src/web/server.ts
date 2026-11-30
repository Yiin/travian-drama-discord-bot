import { serve, type ServerType } from "@hono/node-server";
import type { Client } from "discord.js";
import { createWebApp, type WebAppOptions } from "./app";
import { DiscordMemberDirectory } from "./directory";
import { EventHub } from "./events";

export const DEFAULT_PORT = 3000;

export interface StartWebServerOptions extends Partial<WebAppOptions> {
  port?: number;
}

const serverHubs = new WeakMap<ServerType, EventHub>();

/**
 * Starts the web server on `PORT` (default 3000) in the bot process (design D1).
 * It answers 503 until the Discord client is ready. A failure to listen is
 * logged and never stops the bot.
 */
export function startWebServer(client: Client, options: StartWebServerOptions = {}): ServerType {
  const { port: optPort, ...appOptions } = options;
  const hub = appOptions.hub ?? new EventHub();
  const app = createWebApp({ client, directory: new DiscordMemberDirectory(client), ...appOptions, hub });
  const port = optPort ?? (Number(process.env.PORT) || DEFAULT_PORT);
  const server = serve({ fetch: app.fetch, port }, (info) => console.log(`[web] listening on port ${info.port}`));
  serverHubs.set(server, hub);
  server.on("error", (error) => console.error("[web] server error:", error.message));
  return server;
}

/**
 * Closes the web server's event hub and HTTP listener, tearing down keep-alive
 * and SSE sockets so shutdown finishes promptly.
 */
export function stopWebServer(server: ServerType, timeoutMs = 3_000): Promise<void> {
  serverHubs.get(server)?.close();
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(forceTimer);
      clearTimeout(hardTimer);
      resolve();
    };

    const forceTimer = setTimeout(() => {
      if ("closeAllConnections" in server) server.closeAllConnections();
    }, Math.min(500, timeoutMs));
    forceTimer.unref();

    const hardTimer = setTimeout(finish, timeoutMs);
    hardTimer.unref();

    try {
      server.close(() => finish());
      if ("closeIdleConnections" in server) server.closeIdleConnections();
    } catch {
      finish();
    }
  });
}
