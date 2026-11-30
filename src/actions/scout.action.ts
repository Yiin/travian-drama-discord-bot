import { Client, time, TimestampStyles } from "discord.js";
import { transaction } from "../db";
import { ensureMapData, getVillageAt, formatVillageDisplay } from "../services/map-data";
import { parseAndValidateCoords } from "./validation";
import { ActionContext, PlainActionResult, ScoutRequestActionInput, ScoutRequestActionResult } from "./types";
import { errors } from "./messages";
import {
  addScoutRequest,
  findScoutByMessageId,
  formatScoutId,
  getScoutRequest,
  markScoutDone,
  pruneScoutRequests,
  removeScoutRequest,
  ScoutRequest,
  setScoutGoing,
} from "../services/scout-requests";
import { postScoutCard, updateScoutCard } from "../services/scout-message";
import { cancelScoutNotifications, scheduleScoutNotification } from "../services/scout-scheduler";
import { recordAction } from "../services/action-history";
import { checkPermission } from "./permissions";
import { Scope } from "../config/scope";
import { runInScope } from "./queue";
import { parseTimeToTimestamp } from "../utils/time";
import { isValidReportLink, normalizeReportLink } from "../utils/report-link";

/**
 * Create a scout request: check, store it, post its card to the scout channel
 * and record it for undo (`/scout request`).
 */
export async function executeScoutRequestAction(
  context: ActionContext,
  input: ScoutRequestActionInput
): Promise<ScoutRequestActionResult> {
  const { config, scope, userId } = context;
  if (!config.serverKey) return { success: false, error: errors.notSetUp() };
  if (!config.scoutChannelId) return { success: false, error: errors.channelMissing("scout") };

  const denied = checkPermission(context, "request");
  if (denied) return { success: false, error: denied };

  const coordsResult = parseAndValidateCoords(input.coords);
  if (!coordsResult.success) return { success: false, error: coordsResult.error };
  const { x, y } = coordsResult;

  if (!(await ensureMapData(config.serverKey))) return { success: false, error: errors.mapUnavailable() };

  // May be null for new or unknown villages.
  const village = await getVillageAt(config.serverKey, x, y);
  const villageDisplay = village ? formatVillageDisplay(config.serverKey, village) : `(${x}|${y}) Unknown/new village`;

  const created = addScoutRequest(scope, {
    channelId: config.scoutChannelId,
    x,
    y,
    note: input.note,
    requesterId: userId,
    scoutRoleId: config.scoutRoleId,
  });
  let posted: boolean;
  try {
    posted = await postScoutCard(context.client, scope, created);
  } catch (error) {
    removeScoutRequest(scope, created.id);
    console.error("[ScoutRequest] Failed to post scout card:", error);
    return { success: false, error: errors.channelPostFailed("scout") };
  }
  if (!posted) {
    removeScoutRequest(scope, created.id);
    return { success: false, error: errors.channelGone("scout") };
  }
  const { request, actionId } = transaction(() => {
    pruneScoutRequests(scope);
    const current = getScoutRequest(scope, created.id) ?? created;
    const id = recordAction(scope, {
      type: "SCOUT_REQUEST_ADD",
      userId,
      coords: { x, y },
      requestId: current.id,
      data: { channelIdForCard: current.channelId, messageId: current.messageId },
    });
    return { request: current, actionId: id };
  });

  return {
    success: true,
    actionId,
    actionText: `<@${userId}> requested a scout of ${villageDisplay}`,
    confirmText: `✅ Scout request #${formatScoutId(request.id)} posted for ${villageDisplay}.`,
    scoutId: request.id,
    villageDisplay,
    channelId: request.channelId,
    messageId: request.messageId,
  };
}

/** The open scout request with this id, or the error to show. */
function openScout(scope: Scope, scoutId: number): { request: ScoutRequest } | { error: string } {
  const request = getScoutRequest(scope, scoutId);
  if (!request) return { error: errors.notFound("scout request") };
  if (request.status === "done") return { error: errors.scoutDone() };
  return { request };
}

/**
 * Mark the actor as going to scout, landing at `time` in server time (the
 * "I'm going" modal). Anyone may do this; not undoable.
 */
export async function executeScoutGoingAction(
  context: ActionContext,
  input: { scoutId: number; time: string; displayName: string }
): Promise<PlainActionResult> {
  const { scope, client, userId } = context;
  const open = openScout(scope, input.scoutId);
  if ("error" in open) return { success: false, error: open.error };

  const rawTime = input.time.trim();
  const arrivalAt = parseTimeToTimestamp(rawTime, context.config.serverTimezone) ?? undefined;
  const updated = setScoutGoing(scope, input.scoutId, { userId, displayName: input.displayName, arrivalAt, rawTime });
  if (!updated) return { success: false, error: errors.notFound("scout request") };

  await updateScoutCard(client, scope, updated);

  if (arrivalAt !== undefined && updated.messageId) {
    scheduleScoutNotification(
      client,
      {
        messageId: updated.messageId,
        channelId: updated.channelId,
        guildId: scope.guildId,
        requesterId: updated.requesterId,
        goingUserId: userId,
        goingUserName: input.displayName,
        coords: { x: updated.x, y: updated.y },
        arrivalTimestamp: arrivalAt,
      },
      markScoutMessageAsDoneById
    );
  }

  const when =
    arrivalAt !== undefined
      ? `lands ${time(arrivalAt, TimestampStyles.RelativeTime)}`
      : `at "${rawTime}" (could not read that as a time, so no reminder)`;
  return { success: true, confirmText: `✅ Marked you as going, ${when}.` };
}

/**
 * Post the report link of an open scout request and mark it done
 * (`/scout result` and the result modal). Anyone may do this; not undoable.
 */
export async function executeScoutResultAction(
  context: ActionContext,
  input: { scoutId: number; link: string }
): Promise<PlainActionResult<{ scoutId: number }>> {
  const open = openScout(context.scope, input.scoutId);
  if ("error" in open) return { success: false, error: open.error };
  if (!isValidReportLink(input.link, context.config.serverKey)) return { success: false, error: errors.notReportLink() };

  const done = await completeScout(context.client, context.scope, input.scoutId, normalizeReportLink(input.link));
  if (!done) return { success: false, error: errors.generic() };
  return {
    success: true,
    scoutId: input.scoutId,
    confirmText: `✅ Result saved for #${formatScoutId(input.scoutId)}. The card now links to the report.`,
  };
}

/**
 * Mark a scout done (with the report link when there is one), re-render its
 * card and cancel its reminders. The scout scheduler calls this without a link
 * when the scouts land.
 */
export async function completeScout(client: Client, scope: Scope, scoutId: number, reportUrl?: string): Promise<boolean> {
  const done = transaction(() => {
    const completed = markScoutDone(scope, scoutId, reportUrl);
    if (!completed) return null;
    if (completed.messageId) cancelScoutNotifications(completed.messageId);
    return completed;
  });
  if (!done) return false;
  await updateScoutCard(client, scope, done);
  return true;
}

/**
 * Scout scheduler callback: the scouts landed, so mark the request done.
 * Looks the request up by its card's message id.
 */
export async function markScoutMessageAsDoneById(messageId: string, _channelId: string, client?: Client): Promise<void> {
  if (!client) return;
  const found = findScoutByMessageId(messageId);
  if (!found || found.request.status === "done") return;
  await runInScope(found.scope, () => completeScout(client, found.scope, found.request.id));
}
