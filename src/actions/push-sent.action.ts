import { transaction } from "../db";
import {
  reportResourcesSent,
  getPushRequestById,
  PushRequest,
} from "../services/push-requests";
import { getVillageAt, formatVillageDisplay, getMapLink } from "../services/map-data";
import { updatePushCard, markPushComplete } from "../services/push-message";
import { recordPushContribution } from "../services/push-stats";
import { resolvePushTarget, validateUserHasAccount } from "./push-validation";
import { ActionContext, PushSentActionInput, PushSentActionResult } from "./types";
import { recordAction } from "../services/action-history";
import { formatResources } from "../utils/format";
import { errors } from "./messages";

/**
 * Execute the "push sent" action - report resources sent to a push request.
 *
 * This is the centralized business logic. All interfaces (slash, modal)
 * call this function after parsing their inputs.
 */
export async function executePushSentAction(
  context: ActionContext,
  input: PushSentActionInput
): Promise<PushSentActionResult> {
  const { guildId, scope, config, client, userId } = context;
  const { target, resources, creditUserId } = input;

  // 1. Validate the credited user has a linked account
  const creditedUserId = creditUserId ?? userId;
  const accountResult = validateUserHasAccount(guildId, creditedUserId);
  if (!accountResult.valid) {
    if (creditedUserId !== userId) {
      return { success: false, error: errors.otherAccountNotLinked(creditedUserId) };
    }
    return { success: false, error: accountResult.error };
  }
  const { accountName } = accountResult;

  // 2. Resolve target to request ID
  const targetResult = resolvePushTarget(scope, target);
  if (!targetResult.success) {
    return { success: false, error: targetResult.error };
  }
  const { requestId } = targetResult;

  // 3-5. Snapshot, update request, record stats and undo history atomically
  const saved = transaction(() => {
    const requestBefore = getPushRequestById(scope, requestId);
    if (!requestBefore) {
      return { ok: false as const, error: errors.notFound("push request", requestId) };
    }
    if (requestBefore.closed) {
      return { ok: false as const, error: "⚠️ **This push request is closed.** Undo the close first if it was a mistake." };
    }
    const previousState: PushRequest = {
      ...requestBefore,
      contributors: [...requestBefore.contributors],
    };

    const result = reportResourcesSent(scope, requestId, accountName, resources);
    if ("error" in result) {
      return { ok: false as const, error: result.error };
    }

    recordPushContribution(scope, accountName, result.request.x, result.request.y, resources);

    const actionId = recordAction(scope, {
      type: "PUSH_RESOURCES_SENT",
      userId,
      coords: { x: result.request.x, y: result.request.y },
      requestId,
      previousPushState: previousState,
      data: {
        resources,
        contributorAccount: accountName,
        pushDidComplete: result.isComplete && !result.wasAlreadyComplete,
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
  let actionText: string;
  if (result.isComplete && !result.wasAlreadyComplete) {
    actionText = `**${accountName}** completed push to ${villageDisplay} - **${formatResources(result.request.resourcesSent)}/${formatResources(result.request.resourcesNeeded)}**`;
  } else {
    actionText = `**${accountName}** sent **${formatResources(resources)}** to ${villageDisplay} - **${formatResources(result.request.resourcesSent)}/${formatResources(result.request.resourcesNeeded)}**`;
  }

  const confirmText = result.isComplete && !result.wasAlreadyComplete
    ? `✅ Push to ${villageDisplay} is complete: **${formatResources(result.request.resourcesSent)} / ${formatResources(result.request.resourcesNeeded)}**.`
    : `✅ Added **${formatResources(resources)}** resources to ${villageDisplay}. Now **${formatResources(result.request.resourcesSent)} / ${formatResources(result.request.resourcesNeeded)}**.`;

  // 9. Update the card, or mark complete
  if (result.isComplete && !result.wasAlreadyComplete) {
    await markPushComplete(client, scope, result.request);
  } else {
    await updatePushCard(client, scope, result.request);
  }

  return {
    success: true,
    actionId,
    actionText,
    confirmText,
    villageName,
    resourcesSent: result.request.resourcesSent,
    resourcesNeeded: result.request.resourcesNeeded,
    isComplete: result.isComplete,
    coords: { x: result.request.x, y: result.request.y },
  };
}

