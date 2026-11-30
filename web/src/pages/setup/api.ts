import { queryOptions } from "@tanstack/react-query";
import type { PermissionsQueryResult, SetupQueryResult } from "@server/queries/setup";
import { apiGet, guildPath } from "@/lib/api";
import type { ScopeValue } from "@/lib/scope";

/** Typed by hand: the routes have a 403 branch hono folds into the 200 type. */
export type SetupData = SetupQueryResult;
export type PermissionsData = PermissionsQueryResult;
export type ChannelOption = SetupData["textChannels"][number];

/** Keys start with `setup`, so a `guild_config` write (SSE `["setup", g]`) refetches them. */
export const setupQuery = (g: string) =>
  queryOptions({ queryKey: ["setup", g], queryFn: () => apiGet<SetupData>(`${guildPath(g)}/setup`), retry: false });

export const permissionsQuery = (g: string) =>
  queryOptions({ queryKey: ["setup", g, "permissions"], queryFn: () => apiGet<PermissionsData>(`${guildPath(g)}/permissions`) });

/** The server's gate for `/setup` and `/reminder` (`checkConfigAdmin` and `checkCommandDefault`); undefined until `/me` loads. */
export function canRunSetup(scope: ScopeValue): boolean | undefined {
  return scope.hints ? scope.hints.isConfigAdmin && scope.hints.canSetup : undefined;
}
