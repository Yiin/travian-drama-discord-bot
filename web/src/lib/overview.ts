import type { Mentions } from "./api";
import type { VillageInfo } from "@/components/village-chip";

/**
 * What the Server home reads from `S/overview` (design "API surface"). The
 * route belongs to WD-API-REQ; this is the shape the page expects. If the route
 * returns a different shape, change it here and in `routes/g/$guild/$confed/index.tsx`.
 */
export interface Overview {
  counts: { stack: number; defCalls: number; pushes: number; scouts: number };
  /** Top of the stack queue, in queue order. */
  stack: { id: number; village: VillageInfo; needed: number; sent: number; requesterId: string }[];
  defCalls: { id: number; village: VillageInfo; landingAt: number; needed: number; sent: number }[];
  pushes: { id: number; village: VillageInfo; needed: number; sent: number }[];
  scouts: { id: number; village: VillageInfo; note?: string; going: number }[];
  /** The viewer's linked account, or null when not linked. */
  myAccount: { name: string; sitters: string[] } | null;
  timezone?: string;
  /** Last 20 history rows, newest first. `text` is the action's own description (Discord markdown). */
  activity: { id: number; at: number; userId: string; text: string; state: "done" | "undone" | "expired"; canUndo: boolean }[];
  mentions: Mentions;
}
