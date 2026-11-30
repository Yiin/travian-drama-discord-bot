import { updateGlobalMessage } from "../services/defense-message";
import { ActionContext, PlainActionResult } from "./types";
import { validateDefenseConfig } from "./validation";

/** Re-post the stack queue panel (`/stack list`). Anyone may do this. */
export async function executeStackPanelRefreshAction(context: ActionContext): Promise<PlainActionResult> {
  const validation = validateDefenseConfig(context.scope);
  if (!validation.valid) return { success: false, error: validation.error };
  await updateGlobalMessage(context.client, context.scope);
  return { success: true, confirmText: "✅ Queue panel re-posted." };
}
