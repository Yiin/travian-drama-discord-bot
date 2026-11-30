import { transaction } from "../db";
import {
  reportTroopsSent,
  getRequestById,
  DefenseRequest,
} from "../services/defense-requests";
import { getMapLink, getVillageAt, formatVillageDisplay } from "../services/map-data";
import { recordAction } from "../services/action-history";
import { updateGlobalMessage, LastActionInfo } from "../services/defense-message";
import { recordContribution } from "../services/stats";
import { resolveTarget } from "./validation";
import { ActionContext, SentActionInput, SentActionResult } from "./types";
import { formatTroops } from "../utils/format";

/**
 * Execute the "sent" action - report troops sent to a defense request.
 *
 * This is the centralized business logic. All interfaces (slash, buttons, modals)
 * call this function after parsing their inputs.
 */
export async function executeSentAction(
  context: ActionContext,
  input: SentActionInput
): Promise<SentActionResult> {
  const { guildId, scope, config, client, userId } = context;
  const { target, troops, creditUserId } = input;

  // 1. Resolve target to request ID
  const targetResult = resolveTarget(scope, target);
  if (!targetResult.success) {
    return { success: false, error: targetResult.error };
  }
  const { requestId } = targetResult;

  // 2-5. Snapshot, update request, record stats and undo history atomically
  const saved = transaction(() => {
    const requestBefore = getRequestById(scope, requestId);
    if (!requestBefore) {
      return { ok: false as const, error: `Request #${requestId} not found.` };
    }
    const snapshot: DefenseRequest = {
      ...requestBefore,
      contributors: requestBefore.contributors.map((c) => ({ ...c })),
    };

    const result = reportTroopsSent(scope, requestId, creditUserId, troops);
    if ("error" in result) {
      return { ok: false as const, error: result.error };
    }

    recordContribution(scope, creditUserId, snapshot.x, snapshot.y, troops);

    const actionId = recordAction(scope, {
      type: "TROOPS_SENT",
      userId,
      coords: { x: snapshot.x, y: snapshot.y },
      requestId,
      previousState: snapshot,
      data: {
        troops,
        contributorId: creditUserId,
        didComplete: result.isComplete,
      },
    });
    return { ok: true as const, result, actionId };
  });
  if (!saved.ok) {
    return { success: false, error: saved.error };
  }
  const { result, actionId } = saved;

  // 6. Get village info for display
  const village = await getVillageAt(
    config.serverKey!,
    result.request.x,
    result.request.y
  );
  const villageName = village?.villageName || "Unknown";
  const villageDisplay = village
    ? formatVillageDisplay(config.serverKey!, village)
    : `[(${result.request.x}|${result.request.y})](${getMapLink(config.serverKey!, result.request)})`;

  // 7. Build action text
  const creditUser = `<@${creditUserId}>`;
  const progress = `${formatTroops(result.request.troopsSent)} / ${formatTroops(result.request.troopsNeeded)}`;
  let actionText: string;
  if (result.isComplete) {
    actionText = `${creditUser} completed ${villageDisplay} - **${progress}**`;
  } else {
    actionText = `${creditUser} sent **${formatTroops(troops)}** to ${villageDisplay} - **${progress}**`;
  }
  const confirmText = result.isComplete
    ? `✅ ${villageDisplay} is complete: **${progress}**.`
    : `✅ Added **${formatTroops(troops)}** troops to ${villageDisplay}. Now **${progress}**.`;

  // 8. Update global message
  const lastAction: LastActionInfo = { text: actionText, undoId: actionId };
  try {
    await updateGlobalMessage(client, scope, lastAction);
  } catch (error) {
    console.error("[Sent] stack panel:", error);
  }

  return {
    success: true,
    actionId,
    actionText,
    confirmText,
    villageName,
    troopsSent: result.request.troopsSent,
    troopsNeeded: result.request.troopsNeeded,
    isComplete: result.isComplete,
    coords: { x: result.request.x, y: result.request.y },
  };
}
