import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { getGuildConfig } from "../../config/guild-config";
import { setupStatus } from "../../services/setup-panel";
import { getGuildPlayerData } from "../../services/player-accounts";
import { getSession, avatarUrl } from "../session";
import { permissionHints, visibleConfeds } from "../context";
import { resolveUsers } from "../directory";
import { HEARTBEAT_MS, RECHECK_MS } from "../events";
import { webError, webErrors } from "../result";
import type { GuildEnv, ScopedEnv, SessionEnv } from "../env";

/** `/api/me`, `/api/me/guilds` and the SSE stream `/api/events`. */
export const api = new Hono<SessionEnv>()
  .get("/me", (c) => {
    const { session } = c.var;
    return c.json({ id: session.userId, username: session.username, avatarUrl: avatarUrl(session) });
  })
  .get("/me/guilds", async (c) => {
    const { deps, session } = c.var;
    const guilds = [...deps.client.guilds.cache.values()];
    const members = await Promise.all(guilds.map((guild) => deps.directory.member(guild.id, session.userId)));
    const out = [];
    for (const [i, guild] of guilds.entries()) {
      const member = members[i];
      if (!member) continue;
      const config = getGuildConfig(guild.id);
      const status = setupStatus(config);
      const roles = member.roleIds
        .map((id) => guild.roles.cache.get(id))
        .filter((role) => role !== undefined && role.id !== guild.id)
        .sort((a, b) => b!.position - a!.position)
        .map((role) => ({ id: role!.id, name: role!.name, color: role!.hexColor }));
      out.push({
        id: guild.id,
        name: guild.name,
        iconUrl: guild.iconURL({ size: 64 }),
        timezone: config.serverTimezone ?? null,
        roles,
        setup: { canFinish: status.canFinish, complete: status.complete },
        confeds: visibleConfeds(member, config),
      });
    }
    return c.json(out);
  })
  .get("/events", async (c) => {
    const { deps, session } = c.var;
    const guildId = c.req.query("guild");
    if (!guildId || !(await deps.directory.member(guildId, session.userId))) return webError(c, 404, webErrors.notFound);
    return streamSSE(c, async (stream) => {
      let wake!: () => void;
      const done = new Promise<void>((resolve) => (wake = resolve));
      const unsubscribe = deps.hub.subscribe({
        guildId,
        userId: session.userId,
        send: (event, data) => void stream.writeSSE({ event, data }).catch(wake),
        close: wake,
      });
      const heartbeat = setInterval(() => void stream.write(": ping\n\n").catch(wake), HEARTBEAT_MS);
      // Signed out or left the server: close the stream. The browser reconnects and gets 401 or 404.
      const recheck = setInterval(async () => {
        const live = getSession(session.id, deps.now());
        const member = live ? await deps.directory.member(guildId, session.userId).catch(() => null) : null;
        if (!member) wake();
      }, RECHECK_MS);
      stream.onAbort(wake);
      await stream.writeSSE({ event: "ready", data: "{}" });
      await done;
      clearInterval(heartbeat);
      clearInterval(recheck);
      unsubscribe();
    });
  });

const PICKER_LIMIT = 25;

/** `G/members?q=`: the member picker. Members whose linked account matches come first, then a name search. */
export const guild = new Hono<GuildEnv>()
  .get("/members", async (c) => {
    const { deps, member } = c.var;
    const q = (c.req.query("q") ?? "").trim().toLowerCase();
    if (!q) return c.json([]);
    const accounts = getGuildPlayerData(member.guildId).accounts;
    const accountOf = new Map<string, string>();
    for (const [name, ids] of Object.entries(accounts)) for (const id of ids) accountOf.set(id, name);

    const linkedIds = [...accountOf].filter(([, name]) => name.toLowerCase().includes(q)).map(([id]) => id);
    const linked = await Promise.all(linkedIds.slice(0, PICKER_LIMIT).map((id) => deps.directory.member(member.guildId, id)));
    const searched = await deps.directory.search(member.guildId, q, PICKER_LIMIT);
    const seen = new Set<string>();
    const out = [];
    for (const m of [...linked, ...searched]) {
      if (!m || seen.has(m.userId) || out.length >= PICKER_LIMIT) continue;
      seen.add(m.userId);
      out.push({ id: m.userId, username: m.username, displayName: m.displayName, avatarUrl: m.avatarUrl, account: accountOf.get(m.userId) ?? null });
    }
    return c.json(out);
  })
  /** `G/users?ids=1,2`: names and avatars for the Discord IDs that request reads return. Unknown IDs are left out. */
  .get("/users", async (c) => {
    const { deps, member } = c.var;
    const ids = (c.req.query("ids") ?? "").split(",").filter((id) => /^\d{1,20}$/.test(id));
    return c.json(await resolveUsers(deps.directory, member.guildId, ids));
  });

/** `S/me`: permission hints for the UI. */
export const scoped = new Hono<ScopedEnv>().get("/me", (c) => c.json(permissionHints(c.var.ctx)));
