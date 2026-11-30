import { transaction } from "../db";
import {
  undoAction as performUndo,
  getAction,
  getActionDescription,
  isPushAction,
  isDefCallAction,
  isScoutAction,
  isStatsAction,
} from "../services/action-history";
import { updateGlobalMessage } from "../services/defense-message";
import { updatePushCard, archivePushThread, unarchivePushThread } from "../services/push-message";
import { getPushRequestById } from "../services/push-requests";
import { getRequestById as getDefCallRequestById } from "../services/def-calls";
import {
  refreshHubChannel,
  updateDefCallCard,
  archiveDefCallThread,
  unarchiveDefCallThread,
} from "../services/def-calls-message";
import { scheduleLanding, cancelLanding } from "../services/landing-scheduler";
import { removeContribution, recordContribution } from "../services/stats";
import { cancelScoutNotifications } from "../services/scout-scheduler";
import { removePushContribution } from "../services/push-stats";
import { ActionContext, UndoActionInput, UndoActionResult } from "./types";
import { checkUndoPermission } from "./permissions";

/**
 * Execute the "undo" action - undo a previous action.
 *
 * This is the centralized business logic. All interfaces (slash, buttons, modals)
 * call this function after parsing their inputs.
 */
export async function executeUndoAction(
  context: ActionContext,
  input: UndoActionInput
): Promise<UndoActionResult> {
  const { guildId, scope, client, userId } = context;
  const { actionId } = input;

  // 1. Get the action to show what we're undoing
  const action = getAction(scope, actionId);
  if (!action) {
    return { success: false, error: `Action #${actionId} was not found.` };
  }
  const denied = checkUndoPermission(context, action.userId);
  if (denied) return { success: false, error: denied };

  // 2-3. Perform the undo and reverse stats atomically
  const result = transaction(() => {
    const undoResult = performUndo(scope, actionId);
    if (!undoResult.success) {
      return undoResult;
    }

    // 3. Reverse stats contribution if this was a TROOPS_SENT action
    if (action.type === "TROOPS_SENT" && action.data.troops && action.data.contributorId) {
      removeContribution(
        scope,
        action.data.contributorId,
        action.coords.x,
        action.coords.y,
        action.data.troops
      );
    }

    // 3b. Reverse push stats contribution if this was a PUSH_RESOURCES_SENT action
    if (action.type === "PUSH_RESOURCES_SENT" && action.data.resources && action.data.contributorAccount) {
      removePushContribution(
        scope,
        action.data.contributorAccount,
        action.coords.x,
        action.coords.y,
        action.data.resources
      );
    }

    // 3b'. Reverse push stats adjustment if this was a PUSH_CONTRIBUTION_EDIT action
    if (
      action.type === "PUSH_CONTRIBUTION_EDIT" &&
      action.data.accountName &&
      action.data.oldAmount !== undefined &&
      action.data.newAmount !== undefined
    ) {
      const delta = action.data.newAmount - action.data.oldAmount;
      removePushContribution(
        scope,
        action.data.accountName,
        action.coords.x,
        action.coords.y,
        delta
      );
    }

    // 3b''. Reverse push stats transfer if this was a PUSH_CONTRIBUTION_TRANSFER action
    if (
      action.type === "PUSH_CONTRIBUTION_TRANSFER" &&
      action.data.fromAccount &&
      action.data.toAccount &&
      action.data.transferredAmount
    ) {
      removePushContribution(
        scope,
        action.data.fromAccount,
        action.coords.x,
        action.coords.y,
        -action.data.transferredAmount
      );
      removePushContribution(
        scope,
        action.data.toAccount,
        action.coords.x,
        action.coords.y,
        action.data.transferredAmount
      );
    }

    // 3c. Reverse stats contribution if this was a DEF_CALL_TROOPS_SENT action
    if (action.type === "DEF_CALL_TROOPS_SENT" && action.data.troops) {
      removeContribution(
        scope,
        action.data.contributorId ?? action.userId,
        action.coords.x,
        action.coords.y,
        action.data.troops
      );
    }

    // 3c'. Reverse the stats change of a DEF_CALL_CONTRIBUTION_EDIT action
    if (action.type === "DEF_CALL_CONTRIBUTION_EDIT" && action.data.contributorId) {
      const delta = (action.data.newAmount ?? 0) - (action.data.oldAmount ?? 0);
      if (delta !== 0) {
        recordContribution(scope, action.data.contributorId, action.coords.x, action.coords.y, -delta);
      }
    }

    // 3d. Reverse a manual stats adjustment
    if (action.type === "STATS_ADJUST" && action.data.troops && action.data.contributorId) {
      recordContribution(
        scope,
        action.data.contributorId,
        action.coords.x,
        action.coords.y,
        -action.data.troops
      );
    }

    return undoResult;
  });
  if (!result.success) {
    return { success: false, error: result.message };
  }

  // 4. Update the appropriate message/channel based on action type
  if (isDefCallAction(action)) {
    const request = getDefCallRequestById(scope, result.requestId ?? action.requestId);
    if (request && request.channelId) {
      if (request.closed) {
        cancelLanding(scope, request.id);
        await updateDefCallCard(client, scope, request);
        await archiveDefCallThread(client, request);
      } else {
        await unarchiveDefCallThread(client, request);
        await updateDefCallCard(client, scope, request);
        scheduleLanding(client, scope, request);
      }
    }
    await refreshHubChannel(client, scope);
  } else if (isPushAction(action)) {
    const request = getPushRequestById(scope, result.requestId ?? action.requestId);
    if (request && request.channelId) {
      if (request.closed) {
        await updatePushCard(client, scope, request);
        await archivePushThread(client, request);
      } else {
        await unarchivePushThread(client, request);
        await updatePushCard(client, scope, request);
      }
    }
  } else if (isScoutAction(action)) {
    await deleteScoutCard(client, action.data.channelIdForCard, action.data.messageId);
  } else if (!isStatsAction(action)) {
    try {
      await updateGlobalMessage(client, scope);
    } catch (error) {
      console.error("[Undo] stack panel:", error);
    }
  }

  // 5. Get description of what was undone
  const description = getActionDescription(action);

  // 6. Build action text
  const actionText = `<@${userId}> undid action #${actionId}: ${description}`;
  const detail = result.message.replace(/^Undone:\s*/i, "");
  const confirmText = `✅ Undone #${actionId}: ${description}. ${detail}`;

  return {
    success: true,
    actionId: 0, // An undo is not itself undoable, so no Undo button.
    actionText,
    confirmText,
    description,
  };
}

/** Remove a scout card after its request was undone. */
async function deleteScoutCard(client: Parameters<typeof updateGlobalMessage>[0], channelId?: string, messageId?: string): Promise<void> {
  if (!channelId || !messageId) return;
  cancelScoutNotifications(messageId);
  try {
    const channel = await client.channels.fetch(channelId);
    if (channel && channel.isTextBased()) {
      const message = await channel.messages.fetch(messageId);
      await message.delete();
    }
  } catch (error) {
    console.warn("[Undo] Could not delete scout card:", error);
  }
}
