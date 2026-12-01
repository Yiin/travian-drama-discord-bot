import { queryOptions } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import type { ContributionsQueryResult, VillageDetailQueryResult } from "@server/queries/stats";
import type { WorldInfo } from "@server/services/worlds";
import { apiGet, scopePath, type rpc } from "@/lib/api";

type Scoped = (typeof rpc.api.g)[":guildId"][":confed"];

export type Leaderboard = Exclude<InferResponseType<Scoped["stats"]["leaderboard"]["$get"], 200>, { ok: false }>;
export type UserStats = Exclude<InferResponseType<Scoped["stats"]["users"][":userId"]["$get"], 200>, { ok: false }>;
export type PlayerStats = Extract<InferResponseType<Scoped["stats"]["players"][":name"]["$get"], 200>, { found: true }>;
export type VillageList = Exclude<InferResponseType<Scoped["stats"]["villages"]["$get"], 200>, { ok: false }>;
/** Typed by hand: hono infers `never` for this route's 200 answer. */
export type VillageStats = VillageDetailQueryResult & { users: Leaderboard["users"] };
/** Typed by hand: the route has a 400 branch hono folds into the 200 type. */
export type Contributions = ContributionsQueryResult;

/** Keys start with `stats`, so a `defense_stats` write (SSE `["stats", g, confed]`) refetches all of them. */
const key = (g: string, c: string, ...rest: string[]) => ["stats", g, c, ...rest];

/** `?world=` for a past world; no world means the current one. */
const worldQuery = (world?: string) => (world ? `?world=${encodeURIComponent(world)}` : "");

/** Worlds the scope has stats in, current first (`GET /stats/worlds`). */
export const worldsQuery = (g: string, c: string) =>
  queryOptions({ queryKey: key(g, c, "worlds"), queryFn: () => apiGet<WorldInfo[]>(`${scopePath(g, c)}/stats/worlds`) });

export const leaderboardQuery = (g: string, c: string, world?: string) =>
  queryOptions({
    queryKey: key(g, c, "leaderboard", world ?? ""),
    queryFn: () => apiGet<Leaderboard>(`${scopePath(g, c)}/stats/leaderboard${worldQuery(world)}`),
  });

export const userStatsQuery = (g: string, c: string, userId: string, world?: string) =>
  queryOptions({
    queryKey: key(g, c, "user", userId, world ?? ""),
    queryFn: () => apiGet<UserStats>(`${scopePath(g, c)}/stats/users/${encodeURIComponent(userId)}${worldQuery(world)}`),
  });

export const playerStatsQuery = (g: string, c: string, name: string) =>
  queryOptions({
    queryKey: key(g, c, "player", name),
    queryFn: () => apiGet<PlayerStats>(`${scopePath(g, c)}/stats/players/${encodeURIComponent(name)}`),
    retry: false,
  });

export const villagesQuery = (g: string, c: string, world?: string) =>
  queryOptions({
    queryKey: key(g, c, "villages", world ?? ""),
    queryFn: () => apiGet<VillageList>(`${scopePath(g, c)}/stats/villages${worldQuery(world)}`),
  });

export const villageStatsQuery = (g: string, c: string, coords: string, world?: string) =>
  queryOptions({
    queryKey: key(g, c, "village", coords, world ?? ""),
    queryFn: () => apiGet<VillageStats>(`${scopePath(g, c)}/stats/villages/${encodeURIComponent(coords)}${worldQuery(world)}`),
    retry: false,
  });

export const contributionsQuery = (g: string, c: string, world?: string) =>
  queryOptions({
    queryKey: key(g, c, "contributions", world ?? ""),
    queryFn: () => apiGet<Contributions>(`${scopePath(g, c)}/stats/contributions${worldQuery(world)}`),
  });
