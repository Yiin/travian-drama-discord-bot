import { transaction } from "../db";
import {
  removeRequest,
  getRequestById,
  DefenseRequest,
} from "../services/defense-requests";
import { getVillageAt, getMapLink, formatVillageDisplay } from "../services/map-data";
import { recordAction } from "../services/action-history";
import { updateGlobalMessage } from "../services/defense-message";
import { ActionContext, DeleteDefActionInput, DeleteDefActionResult } from "./types";
import { checkPermission } from "./permissions";

/**
 * Execute the "deletedef" action - delete a defense request.
 *
 * This is the centralized business logic. All interfaces (slash, buttons, modals)
 * call this function after parsing their inputs.
 */
export async function executeDeleteDefAction(
  context: ActionContext,
  input: DeleteDefActionInput
): Promise<DeleteDefActionResult> {
  const { guildId, scope, config, client, userId } = context;
  const { requestId } = input;

  // 1. Check if request exists and get info before deletion
  const existingRequest = getRequestById(scope, requestId);
  if (!existingRequest) {
    return { success: false, error: `Request #${requestId} not found.` };
  }

  const denied = checkPermission(context, "manage", existingRequest.requesterId);
  if (denied) return { success: false, error: denied };

  // 2. Snapshot the request before deletion for undo support
  const snapshot: DefenseRequest = {
    ...existingRequest,
    contributors: existingRequest.contributors.map((c) => ({ ...c })),
  };

  // 3. Get village info for confirmation message
  const village = await getVillageAt(
    config.serverKey!,
    existingRequest.x,
    existingRequest.y
  );
  const villageName = village?.villageName || "Unknown";
  const playerName = village?.playerName || "Unknown";
  const villageDisplay = village
    ? formatVillageDisplay(config.serverKey!, village)
    : `[(${existingRequest.x}|${existingRequest.y})](${getMapLink(config.serverKey!, existingRequest)})`;

  // 4-5. Delete the request and record for undo atomically
  const saved = transaction(() => {
    const removed = removeRequest(scope, requestId);
    if (!removed) {
      return { ok: false as const, error: `Failed to delete request #${requestId}.` };
    }

    const actionId = recordAction(scope, {
      type: "REQUEST_DELETED",
      userId,
      coords: { x: snapshot.x, y: snapshot.y },
      requestId,
      previousState: snapshot,
      data: {},
    });
    return { ok: true as const, actionId };
  });
  if (!saved.ok) {
    return { success: false, error: saved.error };
  }
  const { actionId } = saved;

  // 6. Build action text, update the global message, post the audit line
  const actionText = `<@${userId}> deleted request #${requestId}: ${villageDisplay}`;
  const confirmText = `✅ Deleted request #${requestId}: ${villageDisplay}.`;
  try {
    await updateGlobalMessage(client, scope, { text: actionText, undoId: actionId });
  } catch (error) {
    console.error("[DeleteDef] stack panel:", error);
  }

  return {
    success: true,
    actionId,
    actionText,
    confirmText,
    requestId,
    villageName,
    playerName,
    coords: { x: existingRequest.x, y: existingRequest.y },
  };
}
