import type { InferResponseType } from "hono/client";
import type { rpc } from "./api";
import type { VillageInfo } from "@/components/village-chip";

/** What `S/overview` answers, inferred from the route so a shape change fails the type-check. */
export type Overview = InferResponseType<(typeof rpc.api.g)[":guildId"][":confed"]["overview"]["$get"], 200>;

/** An overview row with coordinates, its map snapshot village and map link. */
interface VillageRow {
  x: number;
  y: number;
  village: { villageName: string; playerName: string; allianceName: string; population: number } | null;
  mapUrl: string | null;
}

/** The chip's view of an overview row. Unknown villages show coordinates only. */
export function villageInfo(row: VillageRow): VillageInfo {
  return {
    x: row.x,
    y: row.y,
    name: row.village?.villageName,
    player: row.village?.playerName,
    alliance: row.village?.allianceName,
    population: row.village?.population,
    mapUrl: row.mapUrl ?? undefined,
  };
}
