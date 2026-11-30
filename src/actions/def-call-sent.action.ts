import { transaction } from "../db";
import {
  reportTroopsSent,
  getRequestById,
} from "../services/def-calls";
import { recordContribution } from "../services/stats";
import { recordAction } from "../services/action-history";
import {
  updateDefCallCard,
  refreshHubChannel,
} from "../services/def-calls-message";
import { validateUserHasAccount } from "./push-validation";
import {
  ActionContext,
  DefCallSentActionInput,
  DefCallSentActionResult,
} from "./types";
import { formatTroops } from "../utils/format";
import { errors } from "./messages";

export async function executeDefCallSentAction(
  context: ActionContext,
  input: DefCallSentActionInput
): Promise<DefCallSentActionResult> {
  const { guildId, scope, client, userId } = context;
  const { requestId, troops, creditUserId } = input;

  const creditedUserId = creditUserId || userId;
  const accountResult = validateUserHasAccount(guildId, creditedUserId);
  if (!accountResult.valid) {
    if (creditUserId && creditUserId !== userId) {
      return {
        success: false,
        error: errors.otherAccountNotLinked(creditUserId),
      };
    }
    return { success: false, error: accountResult.error };
  }
  const { accountName } = accountResult;

  const saved = transaction(() => {
    const requestBefore = getRequestById(scope, requestId);
    if (!requestBefore) {
      return { ok: false as const, error: errors.notFound("defense call", requestId) };
    }
    if (requestBefore.closed) {
      return { ok: false as const, error: errors.defCallClosed() };
    }
    const result = reportTroopsSent(scope, requestId, accountName, troops);
    if ("error" in result) {
      return { ok: false as const, error: result.error };
    }

    recordContribution(
      scope,
      creditedUserId,
      result.request.x,
      result.request.y,
      troops
    );

    const actionId = recordAction(scope, {
      type: "DEF_CALL_TROOPS_SENT",
      userId,
      coords: { x: result.request.x, y: result.request.y },
      requestId,
      data: {
        troops,
        contributorAccount: accountName,
        contributorId: creditedUserId,
      },
    });
    return { ok: true as const, result, actionId };
  });
  if (!saved.ok) {
    return { success: false, error: saved.error };
  }
  const { result, actionId } = saved;

  await updateDefCallCard(client, scope, result.request);
  await refreshHubChannel(client, scope);

  const actionText = `**${accountName}** sent **${formatTroops(troops)}** troops to (${result.request.x}|${result.request.y})`;

  return {
    success: true,
    actionId,
    actionText,
    confirmText: `✅ Added **${formatTroops(troops)}** troops. Total now **${formatTroops(result.request.troopsSent)}**${result.request.troopsNeeded ? ` / ${formatTroops(result.request.troopsNeeded)}` : ""}.`,
    requestId,
    troopsSent: troops,
    totalTroops: result.request.troopsSent,
    coords: { x: result.request.x, y: result.request.y },
  };
}
