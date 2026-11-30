import { transaction } from "../db";
import { transferContribution, getPushRequestById, PushRequest } from "../services/push-requests";
import { getVillageAt, formatVillageDisplay } from "../services/map-data";
import { updatePushCard, postContributionMessage } from "../services/push-message";
import { transferContributionStats } from "../services/push-stats";
import { ActionContext, PushTransferActionInput, PushTransferActionResult } from "./types";
import { recordAction } from "../services/action-history";
import { formatResources } from "../utils/format";
import { checkPermission } from "./permissions";

/**
 * Execute the "push transfer" action - transfer contribution from one player to another.
 */
export async function executePushTransferAction(
  context: ActionContext,
  input: PushTransferActionInput
): Promise<PushTransferActionResult> {
  const { guildId, scope, config, client, userId } = context;
  const { requestId, fromAccount, toAccount } = input;

  const denied = checkPermission(context, "manage");
  if (denied) return { success: false, error: denied };

  // 1. Get request before transfer (deep copy for undo)
  const request = getPushRequestById(scope, requestId);
  if (!request) {
    return { success: false, error: `Push request #${requestId} not found.` };
  }
  const previousState: PushRequest = {
    ...request,
    contributors: request.contributors.map(c => ({ ...c })),
  };

  // 2-3. Transfer contribution, transfer stats, and record for undo atomically
  const saved = transaction(() => {
    const result = transferContribution(scope, requestId, fromAccount, toAccount);
    if (!result.success) {
      return { ok: false as const, error: result.error! };
    }

    const transferredAmount = result.transferredAmount!;

    transferContributionStats(scope, fromAccount, toAccount, request.x, request.y, transferredAmount);

    const actionId = recordAction(scope, {
      type: "PUSH_CONTRIBUTION_TRANSFER",
      userId,
      coords: { x: request.x, y: request.y },
      requestId,
      previousPushState: previousState,
      data: {
        fromAccount,
        toAccount,
        transferredAmount,
      },
    });
    return { ok: true as const, result, transferredAmount, actionId };
  });
  if (!saved.ok) {
    return { success: false, error: saved.error };
  }
  const { result, transferredAmount, actionId } = saved;

  // 4. Get village info for display
  const village = await getVillageAt(config.serverKey!, request.x, request.y);

  // 6. Build action text
  const villageDisplay = village
    ? formatVillageDisplay(config.serverKey!, village)
    : `(${request.x}|${request.y})`;
  const actionText = `<@${userId}> transferred **${formatResources(transferredAmount)}** from **${fromAccount}** to **${toAccount}** (${villageDisplay})`;

  // 7. Post transfer notification in the channel and update embed
  await postContributionMessage(
    client,
    result.request!,
    `🔄 Transferred contribution: **${fromAccount}** → **${toAccount}** (**${formatResources(transferredAmount)}**)`
  );
  await updatePushCard(client, scope, result.request!);

  return {
    success: true,
    actionId,
    actionText,
    requestId,
    fromAccount,
    toAccount,
    transferredAmount,
    coords: { x: request.x, y: request.y },
  };
}

