import type { HistoryRow } from "@/lib/requests";

export type Area = "stack" | "def-call" | "push" | "scout" | "stats";

export const AREA_LABEL: Record<Area, string> = {
  stack: "Stack",
  "def-call": "Def call",
  push: "Push",
  scout: "Scout",
  stats: "Stats",
};

/** Which feature an undo-history entry belongs to, from its `ActionType` (`src/services/action-history.ts`). */
export function areaOf(type: HistoryRow["type"]): Area {
  if (type.startsWith("DEF_CALL_")) return "def-call";
  if (type.startsWith("PUSH_")) return "push";
  if (type.startsWith("SCOUT_")) return "scout";
  if (type === "STATS_ADJUST") return "stats";
  return "stack";
}
