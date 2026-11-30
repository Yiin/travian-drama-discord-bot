import { resetStats } from "../services/stats";
import { checkConfigAdmin } from "./permissions";
import { ActionContext, PlainActionResult } from "./types";

/** Clear the scope's defense stats (`/stats reset`). Config admins only; not undoable. */
export function executeStatsResetAction(context: ActionContext): PlainActionResult {
  const denied = checkConfigAdmin(context);
  if (denied) return { success: false, error: denied };
  resetStats(context.scope);
  return { success: true, confirmText: "All stats have been reset." };
}
