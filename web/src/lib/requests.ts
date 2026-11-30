import { queryOptions, useQuery } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import type { VillageInfo } from "@/components/village-chip";
import { apiGet, guildPath, scopePath, type rpc } from "./api";
import { useScope } from "./scope";

/**
 * Reads for the request pages (stack, def calls, pushes, scouts, history).
 * Types come from the server routes (`AppType`), so a changed field breaks the build.
 * Query keys start with the SSE names (`src/web/events.ts`), so live events refetch them.
 */

type Scoped = (typeof rpc.api.g)[":guildId"][":confed"];
type Guild = (typeof rpc.api.g)[":guildId"];

export type StackQueue = InferResponseType<Scoped["stack"]["$get"], 200>;
export type StackRequest = StackQueue["requests"][number];
// The list routes, not `/:id`: a route that can also answer 404 loses its 200 type.
export type DefCall = InferResponseType<Scoped["def-calls"]["$get"], 200>[number];
export type DefCallStatus = DefCall["status"];
export type Push = InferResponseType<Scoped["pushes"]["$get"], 200>[number];
export type PushStatus = Push["status"];
export type Scout = InferResponseType<Scoped["scouts"]["$get"], 200>[number];
export type ScoutStatus = Scout["status"];
export type HistoryRow = InferResponseType<Scoped["history"]["$get"], 200>[number];
export type PushLeaderRow = InferResponseType<Scoped["push-stats"]["$get"], 200>[number];
/** `getPlayerPushStats` (`src/services/push-stats.ts`), spelled out for the same 404 reason. */
export interface PlayerPushStats {
  accountName: string;
  totalResources: number;
  villages: { x: number; y: number; resources: number }[];
}
type Accounts = InferResponseType<Guild["accounts"]["$get"], 200>;
type Lookup = InferResponseType<Guild["lookup"]["$get"], 200>;

const scoped = (guildId: string, confed: string, rest: string) => `${scopePath(guildId, confed)}/${rest}`;

export function stackQuery(guildId: string, confed: string) {
  return queryOptions({
    queryKey: ["stack", guildId, confed],
    queryFn: () => apiGet<StackQueue>(scoped(guildId, confed, "stack")),
  });
}

export function defCallsQuery(guildId: string, confed: string, status: DefCallStatus) {
  return queryOptions({
    queryKey: ["def-calls", guildId, confed, status],
    queryFn: () => apiGet<DefCall[]>(scoped(guildId, confed, `def-calls?status=${status}`)),
  });
}

export function defCallQuery(guildId: string, confed: string, id: number) {
  return queryOptions({
    queryKey: ["def-calls", guildId, confed, "detail", id],
    queryFn: () => apiGet<DefCall>(scoped(guildId, confed, `def-calls/${id}`)),
  });
}

export function pushesQuery(guildId: string, confed: string, status: PushStatus) {
  return queryOptions({
    queryKey: ["pushes", guildId, confed, status],
    queryFn: () => apiGet<Push[]>(scoped(guildId, confed, `pushes?status=${status}`)),
  });
}

export function pushQuery(guildId: string, confed: string, id: number) {
  return queryOptions({
    queryKey: ["pushes", guildId, confed, "detail", id],
    queryFn: () => apiGet<Push>(scoped(guildId, confed, `pushes/${id}`)),
  });
}

export function pushStatsQuery(guildId: string, confed: string) {
  return queryOptions({
    queryKey: ["push-stats", guildId, confed],
    queryFn: () => apiGet<PushLeaderRow[]>(scoped(guildId, confed, "push-stats")),
  });
}

export function playerPushStatsQuery(guildId: string, confed: string, name: string) {
  return queryOptions({
    queryKey: ["push-stats", guildId, confed, "player", name],
    queryFn: () => apiGet<PlayerPushStats>(scoped(guildId, confed, `push-stats/players/${encodeURIComponent(name)}`)),
  });
}

export function scoutsQuery(guildId: string, confed: string, status: ScoutStatus) {
  return queryOptions({
    queryKey: ["scouts", guildId, confed, status],
    queryFn: () => apiGet<Scout[]>(scoped(guildId, confed, `scouts?status=${status}`)),
  });
}

export function historyQuery(guildId: string, confed: string) {
  return queryOptions({
    queryKey: ["history", guildId, confed],
    queryFn: () => apiGet<HistoryRow[]>(scoped(guildId, confed, "history")),
  });
}

/** `G/accounts`: linked accounts and their members. Same key as the Accounts page, so both share one cache entry. */
export function accountsQuery(guildId: string) {
  return queryOptions({
    queryKey: ["accounts", guildId],
    queryFn: () => apiGet<Accounts>(`${guildPath(guildId)}/accounts`),
    staleTime: 60_000,
  });
}

/** `G/lookup?q=`: a village at coordinates, a player search, or (empty q) just the server key. */
export function lookupQuery(guildId: string, q: string) {
  return queryOptions({
    queryKey: ["lookup", guildId, q],
    queryFn: () => apiGet<Lookup>(`${guildPath(guildId)}/lookup?q=${encodeURIComponent(q)}`),
    staleTime: 5 * 60_000,
  });
}

/** The scope the page runs in. Request pages only render inside `/g/:guild/:confed`. */
export function usePageScope() {
  const scope = useScope();
  if (!scope) throw new Error("Request pages need a server scope.");
  return { scope, guildId: scope.guild.id, confed: scope.confed, base: scopePath(scope.guild.id, scope.confed) };
}

export interface Person {
  name: string;
  avatarUrl: string | null;
  /** Linked in-game account, when the member has one. */
  account: string | null;
}

/**
 * Names for the Discord IDs the request reads return.
 * shortcut: built from `G/accounts`, so only members with a linked account (or a sitter seat) have a name;
 * others show as "Unknown member". Switch to `G/users?ids=` when travian-drama-discord-bot-9w8.11 lands.
 */
export function usePeople() {
  const { guildId } = usePageScope();
  const { data } = useQuery(accountsQuery(guildId));
  const accountOf = new Map<string, string>();
  const ownersOf = new Map<string, string[]>();
  for (const player of data?.players ?? []) {
    ownersOf.set(player.name.toLowerCase(), player.owners);
    for (const id of player.owners) accountOf.set(id, player.name);
  }
  return {
    person(userId: string): Person {
      const user = data?.users[userId];
      return { name: user?.displayName ?? accountOf.get(userId) ?? "Unknown member", avatarUrl: user?.avatarUrl ?? null, account: accountOf.get(userId) ?? null };
    },
    /** The Discord members who own an in-game account (for crediting a contributor row). */
    ownersOf(account: string): string[] {
      return ownersOf.get(account.toLowerCase()) ?? [];
    },
    /** Every linked account name, sorted. */
    accounts(): string[] {
      return (data?.players ?? []).map((p) => p.name).sort((a, b) => a.localeCompare(b));
    },
    myAccount: data?.me.account ?? null,
    myUserId: data?.me.userId ?? null,
  };
}

/** The server key, for map links. shortcut: read from `G/lookup`; rows carry their own links after -9w8.11. */
export function useServerKey(): string | null {
  const { guildId } = usePageScope();
  const { data } = useQuery({ ...lookupQuery(guildId, ""), staleTime: 30 * 60_000 });
  return data?.serverKey ?? null;
}

type VillageRow = { x: number; y: number; village: { villageName: string; playerName: string; allianceName: string; population: number } | null };

/** A request row's coordinates and map data as a `VillageChip` value. */
export function toVillage(row: VillageRow, serverKey: string | null): VillageInfo {
  const v = row.village;
  return {
    x: row.x,
    y: row.y,
    name: v?.villageName,
    player: v?.playerName,
    alliance: v?.allianceName || undefined,
    population: v?.population,
    mapUrl: serverKey ? `https://${serverKey}.travian.com/karte.php?x=${row.x}&y=${row.y}` : undefined,
  };
}

/** Def-call landing and scout arrival times are Unix seconds; everything else is milliseconds. */
export const fromUnix = (seconds: number) => seconds * 1000;
