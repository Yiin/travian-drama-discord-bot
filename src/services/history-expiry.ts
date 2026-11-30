import { docStore, transaction } from "../db";
import type { GuildActionHistory } from "./action-history";

/** One row per scope in `action_history`. Was `data/action-history.json`. */
export const actionHistoryStore = docStore<GuildActionHistory>("action_history", "scope_key");

/**
 * Mark every not-yet-undone action of a scope as undone with a reason.
 * Used when request IDs change meaning (position → stable id), because the
 * stored `requestId` of older actions can no longer be trusted.
 *
 * Shares the `action_history` doc store with `action-history.ts` so both
 * callers go through one writer without a circular import.
 */
export function expireActionHistory(guildId: string, reason: string): number {
  return transaction(() => {
    const history = actionHistoryStore.get(guildId);
    if (!history || !Array.isArray(history.actions)) return 0;

    let expired = 0;
    for (const action of history.actions) {
      if (action.undone) continue;
      action.undone = true;
      action.expiredReason = reason;
      expired++;
    }
    if (expired > 0) {
      actionHistoryStore.put(guildId, history);
    }
    return expired;
  });
}
