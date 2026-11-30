import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { apiGet, guildPath, type rpc } from "@/lib/api";

type Guild = (typeof rpc.api.g)[":guildId"];

export type LookupResult = InferResponseType<Guild["lookup"]["$get"], 200>;
export type PlayerSearchRow = Extract<LookupResult, { kind: "players" }>["players"][number];
export type FoundVillage = NonNullable<Extract<LookupResult, { kind: "village" }>["village"]>;
export type PlayerDetail = Exclude<InferResponseType<Guild["players"][":id"]["$get"], 200>, { ok: false }>;

/** `G/lookup?q=`: coordinates, a player name, or a profile link. Map data changes daily, so results stay fresh for a minute. */
export const lookupQuery = (g: string, q: string) =>
  queryOptions({
    queryKey: ["lookup", g, q],
    queryFn: () => apiGet<LookupResult>(`${guildPath(g)}/lookup?q=${encodeURIComponent(q)}`),
    enabled: q !== "",
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });

export const playerQuery = (g: string, id: number, serverKey?: string) =>
  queryOptions({
    queryKey: ["lookup", g, "player", id, serverKey ?? ""],
    queryFn: () => apiGet<PlayerDetail>(`${guildPath(g)}/players/${id}${serverKey ? `?serverKey=${encodeURIComponent(serverKey)}` : ""}`),
    staleTime: 60_000,
    retry: false,
  });
