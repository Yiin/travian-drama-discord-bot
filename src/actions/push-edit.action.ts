import { transaction } from "../db";
import { updatePushRequest, getPushRequestById, PushRequest } from "../services/push-requests";
import { getVillageAt, formatVillageDisplay } from "../services/map-data";
import { updatePushCard, postContributionMessage } from "../services/push-message";
import { ActionContext, PushEditActionInput, PushEditActionResult } from "./types";
import { recordAction } from "../services/action-history";
import { formatResources } from "../utils/format";
import { checkPermission } from "./permissions";

/**
 * Execute the "push edit" action - edit a push request's amount.
 */
export async function executePushEditAction(
  context: ActionContext,
  input: PushEditActionInput
): Promise<PushEditActionResult> {
  const { guildId, scope, config, client, userId } = context;
  const { requestId, resourcesNeeded } = input;

  // 1. Get request before edit (deep copy for undo)
  const request = getPushRequestById(scope, requestId);
  if (!request) {
    return { success: false, error: `Push request #${requestId} not found.` };
  }

  const denied = checkPermission(context, "manage", request.requesterId);
  if (denied) return { success: false, error: denied };
  const previousState: PushRequest = {
    ...request,
    contributors: [...request.contributors],
  };

  const oldAmount = request.resourcesNeeded;

  // 2. Update the request and record for undo atomically
  const saved = transaction(() => {
    const result = updatePushRequest(scope, requestId, { resourcesNeeded });
    if ("error" in result) {
      return { ok: false as const, error: result.error };
    }

    const actionId = recordAction(scope, {
      type: "PUSH_REQUEST_EDIT",
      userId,
      coords: { x: request.x, y: request.y },
      requestId,
      previousPushState: previousState,
      data: {
        resourcesNeeded,
        previousResourcesNeeded: oldAmount,
      },
    });
    return { ok: true as const, result, actionId };
  });
  if (!saved.ok) {
    return { success: false, error: saved.error };
  }
  const { result, actionId } = saved;

  // 3. Get village info for display
  const village = await getVillageAt(config.serverKey!, request.x, request.y);

  // 5. Build action text
  const villageDisplay = village
    ? formatVillageDisplay(config.serverKey!, village)
    : `(${request.x}|${request.y})`;
  const actionText = `<@${userId}> changed push request (${villageDisplay}): ${formatResources(oldAmount)} → ${formatResources(resourcesNeeded)}`;

  // 6. Post edit notification in the channel and update embed
  await postContributionMessage(client, result, `📝 Changed target: **${formatResources(oldAmount)}** → **${formatResources(resourcesNeeded)}**`);
  await updatePushCard(client, scope, result);

  return {
    success: true,
    actionId,
    actionText,
    requestId,
    oldAmount,
    newAmount: resourcesNeeded,
    coords: { x: request.x, y: request.y },
  };
}

