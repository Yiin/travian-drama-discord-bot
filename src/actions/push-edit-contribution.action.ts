import { transaction } from "../db";
import { updateContributorResources, getPushRequestById, PushRequest } from "../services/push-requests";
import { getVillageAt, formatVillageDisplay } from "../services/map-data";
import { updatePushCard, postContributionMessage } from "../services/push-message";
import { adjustContributionStats } from "../services/push-stats";
import { ActionContext, PushEditContributionActionInput, PushEditContributionActionResult } from "./types";
import { recordAction } from "../services/action-history";
import { formatResources } from "../utils/format";
import { checkPermission } from "./permissions";
import { getAccountForUser } from "../services/player-accounts";

/**
 * Execute the "push edit contribution" action - edit a contributor's resource amount.
 */
export async function executePushEditContributionAction(
  context: ActionContext,
  input: PushEditContributionActionInput
): Promise<PushEditContributionActionResult> {
  const { guildId, scope, config, client, userId } = context;
  const { requestId, accountName, newAmount } = input;

  // 1. Get request before edit (deep copy for undo)
  const request = getPushRequestById(scope, requestId);
  if (!request) {
    return { success: false, error: `Push request #${requestId} not found.` };
  }
  // Your own linked account's contribution is yours to fix; anyone else's needs manage
  const ownAccount = getAccountForUser(guildId, userId);
  if (ownAccount?.toLowerCase() !== accountName.toLowerCase()) {
    const denied = checkPermission(context, "manage");
    if (denied) return { success: false, error: denied };
  }
  const previousState: PushRequest = {
    ...request,
    contributors: request.contributors.map(c => ({ ...c })),
  };

  // 2-3. Update contributor resources, adjust stats, and record for undo atomically
  const saved = transaction(() => {
    const result = updateContributorResources(scope, requestId, accountName, newAmount);
    if (!result.success) {
      return { ok: false as const, error: result.error! };
    }

    const oldAmount = result.previousAmount!;
    const adjustment = newAmount - oldAmount;

    adjustContributionStats(scope, accountName, request.x, request.y, adjustment);

    const actionId = recordAction(scope, {
      type: "PUSH_CONTRIBUTION_EDIT",
      userId,
      coords: { x: request.x, y: request.y },
      requestId,
      previousPushState: previousState,
      data: {
        accountName,
        oldAmount,
        newAmount,
      },
    });
    return { ok: true as const, result, oldAmount, actionId };
  });
  if (!saved.ok) {
    return { success: false, error: saved.error };
  }
  const { result, oldAmount, actionId } = saved;

  // 4. Get village info for display
  const village = await getVillageAt(config.serverKey!, request.x, request.y);

  // 6. Build action text
  const villageDisplay = village
    ? formatVillageDisplay(config.serverKey!, village)
    : `(${request.x}|${request.y})`;
  const actionText = `<@${userId}> changed **${accountName}** contribution (${villageDisplay}): ${formatResources(oldAmount)} → ${formatResources(newAmount)}`;

  // 7. Post edit notification in the channel and update embed
  await postContributionMessage(
    client,
    result.request!,
    `📝 Changed **${accountName}** contribution: **${formatResources(oldAmount)}** → **${formatResources(newAmount)}**`
  );
  await updatePushCard(client, scope, result.request!);

  return {
    success: true,
    actionId,
    actionText,
    requestId,
    accountName,
    oldAmount,
    newAmount,
    coords: { x: request.x, y: request.y },
  };
}

