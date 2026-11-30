import { transaction } from "../db";
import {
  closeRequest,
  getRequestById,
  DefCallRequest,
} from "../services/def-calls";
import {
  archiveDefCallThread,
  updateDefCallCard,
  refreshHubChannel,
} from "../services/def-calls-message";
import { cancelLanding } from "../services/landing-scheduler";
import { recordAction } from "../services/action-history";
import {
  ActionContext,
  DefCallCloseActionInput,
  DefCallCloseActionResult,
  DefCallCloseActionSuccess,
} from "./types";
import { checkPermission } from "./permissions";

export interface CloseOptions {
  /**
   * Runs after the state changed and before the thread is archived. Callers use
   * it to send their reply: Discord rejects interaction edits and reactions in
   * an archived thread.
   */
  onClosed?: (result: DefCallCloseActionSuccess) => Promise<void>;
}

export async function executeDefCallCloseAction(
  context: ActionContext,
  input: DefCallCloseActionInput,
  options: CloseOptions
): Promise<DefCallCloseActionResult> {
  const { guildId, scope, client, userId } = context;
  const { requestId } = input;

  const request = getRequestById(scope, requestId);
  if (!request) {
    return { success: false, error: `Request #${requestId} not found.` };
  }

  const denied = checkPermission(context, "manage", request.requesterId);
  if (denied) return { success: false, error: denied };

  const previousState: DefCallRequest = {
    ...request,
    contributors: [...request.contributors],
  };

  const saved = transaction(() => {
    const closed = closeRequest(scope, requestId);
    if ("error" in closed) {
      return { ok: false as const, error: closed.error };
    }

    const actionId = recordAction(scope, {
      type: "DEF_CALL_CLOSED",
      userId,
      coords: { x: request.x, y: request.y },
      requestId,
      previousDefCallState: previousState,
      data: {
        channelId: request.channelId,
      },
    });
    return { ok: true as const, closed, actionId };
  });
  if (!saved.ok) {
    return { success: false, error: saved.error };
  }
  const { closed, actionId } = saved;

  cancelLanding(scope, requestId);
  await updateDefCallCard(client, scope, closed);

  const result: DefCallCloseActionSuccess = {
    success: true,
    actionId,
    actionText: `Request (${request.x}|${request.y}) closed.`,
    confirmText: "✅ Request closed. The thread is archived; undo reopens it.",
    requestId,
    coords: { x: request.x, y: request.y },
  };

  if (options.onClosed) {
    try {
      await options.onClosed(result);
    } catch (error) {
      console.error("[DefCallClose] Reply before archive failed:", error);
    }
  }
  await archiveDefCallThread(client, closed);
  await refreshHubChannel(client, scope);

  return result;
}
