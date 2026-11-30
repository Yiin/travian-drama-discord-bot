import type { EnrichedVillageCoords } from "@server/queries/stats";
import type { VillageInfo } from "@/components/village-chip";
import { formatInZone } from "@/lib/time";

/** A stats row's map data as the village chip wants it. */
export function toVillage(v: EnrichedVillageCoords): VillageInfo {
  return {
    x: v.x,
    y: v.y,
    name: v.villageName ?? undefined,
    player: v.playerName ?? undefined,
    alliance: v.allianceName ?? undefined,
    rallyUrl: v.rallyUrl ?? undefined,
    mapUrl: v.mapUrl ?? undefined,
  };
}

/** "since Mon 30 Nov" for a reset time; a stats store that was never reset counts from the start. */
export function sinceText(lastReset: number, timeZone?: string): string {
  return lastReset > 0 ? `since ${formatInZone(lastReset, timeZone, "date")}` : "since tracking began";
}

