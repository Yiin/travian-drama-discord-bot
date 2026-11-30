import { createContext, useContext } from "react";
import type { GuildSummary, PermissionHints } from "./api";

/** The server (and confed, on scoped pages) the user is looking at. */
export interface ScopeValue {
  guild: GuildSummary;
  /** The confed in the URL, or the last one used on guild-wide pages. */
  confed: string;
  /** Permission hints for that confed (`S/me`). Undefined while loading. */
  hints?: PermissionHints;
}

export const ScopeContext = createContext<ScopeValue | null>(null);

/** The current server, or null outside `/g/:guild`. */
export function useScope(): ScopeValue | null {
  return useContext(ScopeContext);
}

const LAST_CONFED = "drama-confed:";

/** The confed the user last opened in a guild, so guild-wide pages link back to it. */
export function lastConfed(guild: GuildSummary): string {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(LAST_CONFED + guild.id);
  } catch {
    // Storage blocked: fall back to the first visible confed.
  }
  return guild.confeds.find((c) => c.id === saved)?.id ?? guild.confeds[0]?.id ?? "main";
}

const LAST_GUILD = "drama-guild";

/** The server the user last opened, so site pages (Help) can link into it. */
export function lastGuildId(): string | null {
  try {
    return localStorage.getItem(LAST_GUILD);
  } catch {
    return null;
  }
}

export function rememberConfed(guildId: string, confed: string) {
  try {
    localStorage.setItem(LAST_CONFED + guildId, confed);
    localStorage.setItem(LAST_GUILD, guildId);
  } catch {
    // Not worth failing over.
  }
}
