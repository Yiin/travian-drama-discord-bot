import { queryOptions } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { apiGet, guildPath, type rpc } from "@/lib/api";

type Guild = (typeof rpc.api.g)[":guildId"];

export type Accounts = InferResponseType<Guild["accounts"]["$get"], 200>;

/** Key starts with `accounts`, so a `player_accounts` write (SSE `["accounts", g]`) refetches it. */
export const accountsQuery = (g: string) =>
  queryOptions({ queryKey: ["accounts", g], queryFn: () => apiGet<Accounts>(`${guildPath(g)}/accounts`) });
