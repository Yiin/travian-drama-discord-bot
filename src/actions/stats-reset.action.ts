import { resetStats } from "../services/stats";
import { currentWorld, worldLabel } from "../services/worlds";
import { success } from "./messages";
import { checkConfigAdmin } from "./permissions";
import { ActionContext, PlainActionResult } from "./types";

/** Clear the scope's defense stats in the current world (`/stats reset`). Config admins only; not undoable. */
export function executeStatsResetAction(context: ActionContext): PlainActionResult {
  const denied = checkConfigAdmin(context);
  if (denied) return { success: false, error: denied };
  const label = worldLabel(currentWorld(context.scope));
  resetStats(context.scope);
  return { success: true, confirmText: success.statsReset(label) };
}
