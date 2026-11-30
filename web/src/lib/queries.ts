import { queryOptions, useQuery } from "@tanstack/react-query";
import { ApiError, apiGet, rpc, scopePath, unwrap, type GuildSummary, type PermissionHints, type SessionUser } from "./api";
import type { Overview } from "./overview";

/**
 * Query keys match the keys the SSE hub sends (`src/web/events.ts`):
 * `[name, guildId, confed]` for scoped data, `[name, guildId]` for guild data.
 */

/** The signed-in user, or null when signed out. */
export const sessionQuery = queryOptions({
  queryKey: ["session"],
  queryFn: async (): Promise<SessionUser | null> => {
    try {
      return await unwrap<SessionUser>(rpc.api.me.$get() as never);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return null;
      throw error;
    }
  },
  staleTime: 5 * 60_000,
});

export const guildsQuery = queryOptions({
  queryKey: ["guilds"],
  queryFn: () => unwrap<GuildSummary[]>(rpc.api.me.guilds.$get() as never),
  staleTime: 60_000,
});

export function hintsQuery(guildId: string, confed: string) {
  return queryOptions({
    queryKey: ["me", guildId, confed],
    queryFn: () => apiGet<PermissionHints>(`${scopePath(guildId, confed)}/me`),
    staleTime: 60_000,
  });
}

export function overviewQuery(guildId: string, confed: string) {
  return queryOptions({
    queryKey: ["overview", guildId, confed],
    queryFn: () => apiGet<Overview>(`${scopePath(guildId, confed)}/overview`),
  });
}

export const useSession = () => useQuery(sessionQuery);
export const useGuilds = () => useQuery(guildsQuery);
