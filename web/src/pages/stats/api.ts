import { queryOptions } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import type { ContributionsQueryResult, VillageDetailQueryResult } from "@server/queries/stats";
import { apiGet, scopePath, type rpc } from "@/lib/api";

type Scoped = (typeof rpc.api.g)[":guildId"][":confed"];

export type Leaderboard = InferResponseType<Scoped["stats"]["leaderboard"]["$get"], 200>;
export type UserStats = Exclude<InferResponseType<Scoped["stats"]["users"][":userId"]["$get"], 200>, { ok: false }>;
export type PlayerStats = Extract<InferResponseType<Scoped["stats"]["players"][":name"]["$get"], 200>, { found: true }>;
export type VillageList = InferResponseType<Scoped["stats"]["villages"]["$get"], 200>;
/** Typed by hand: hono infers `never` for this route's 200 answer. */
export type VillageStats = VillageDetailQueryResult & { users: Leaderboard["users"] };
/** Typed by hand: the route has a 400 branch hono folds into the 200 type. */
export type Contributions = ContributionsQueryResult;

/** Keys start with `stats`, so a `defense_stats` write (SSE `["stats", g, confed]`) refetches all of them. */
const key = (g: string, c: string, ...rest: string[]) => ["stats", g, c, ...rest];

export const leaderboardQuery = (g: string, c: string) =>
  queryOptions({ queryKey: key(g, c, "leaderboard"), queryFn: () => apiGet<Leaderboard>(`${scopePath(g, c)}/stats/leaderboard`) });

export const userStatsQuery = (g: string, c: string, userId: string) =>
  queryOptions({
    queryKey: key(g, c, "user", userId),
    queryFn: () => apiGet<UserStats>(`${scopePath(g, c)}/stats/users/${encodeURIComponent(userId)}`),
  });

export const playerStatsQuery = (g: string, c: string, name: string) =>
  queryOptions({
    queryKey: key(g, c, "player", name),
    queryFn: () => apiGet<PlayerStats>(`${scopePath(g, c)}/stats/players/${encodeURIComponent(name)}`),
    retry: false,
  });

export const villagesQuery = (g: string, c: string) =>
  queryOptions({ queryKey: key(g, c, "villages"), queryFn: () => apiGet<VillageList>(`${scopePath(g, c)}/stats/villages`) });

export const villageStatsQuery = (g: string, c: string, coords: string) =>
  queryOptions({
    queryKey: key(g, c, "village", coords),
    queryFn: () => apiGet<VillageStats>(`${scopePath(g, c)}/stats/villages/${encodeURIComponent(coords)}`),
    retry: false,
  });

export const contributionsQuery = (g: string, c: string) =>
  queryOptions({ queryKey: key(g, c, "contributions"), queryFn: () => apiGet<Contributions>(`${scopePath(g, c)}/stats/contributions`) });
