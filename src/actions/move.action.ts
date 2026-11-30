import { transaction } from "../db";
import { moveRequest, getRequestById, getRequestPosition } from "../services/defense-requests";
import { updateGlobalMessage } from "../services/defense-message";
import { recordAction } from "../services/action-history";
import { ActionContext, MoveActionInput, MoveActionResult } from "./types";
import { checkPermission } from "./permissions";

/**
 * Execute the "move" action - move a defense request to a different position.
 */
export async function executeMoveAction(
  context: ActionContext,
  input: MoveActionInput
): Promise<MoveActionResult> {
  const { guildId, scope, client, userId } = context;
  const { requestId, toPosition } = input;

  const denied = checkPermission(context, "manage");
  if (denied) return { success: false, error: denied };

  // 1-2. Execute the move and record for undo atomically
  const saved = transaction(() => {
    const request = getRequestById(scope, requestId);
    const fromPosition = getRequestPosition(scope, requestId);

    const result = moveRequest(scope, requestId, toPosition);
    if (!result.success) {
      return { ok: false as const, error: result.error! };
    }

    const actionId = recordAction(scope, {
      type: "REQUEST_MOVED",
      userId,
      coords: { x: request?.x ?? 0, y: request?.y ?? 0 },
      requestId,
      data: { fromPosition, toPosition },
    });
    return { ok: true as const, actionId };
  });
  if (!saved.ok) {
    return { success: false, error: saved.error };
  }
  const { actionId } = saved;

  // 3. Build action text, update the global message, post the audit line
  const actionText = `<@${userId}> moved request #${requestId} to position ${toPosition}`;
  const confirmText = `✅ Moved request #${requestId} to position ${toPosition}.`;
  try {
    await updateGlobalMessage(client, scope, { text: actionText, undoId: actionId });
  } catch (error) {
    console.error("[Move] stack panel:", error);
  }

  return {
    success: true,
    actionId,
    actionText,
    confirmText,
    requestId,
    toPosition,
  };
}
