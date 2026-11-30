import { transaction } from "../db";
import { addRequest } from "../services/defense-requests";
import {
  getVillageAt,
  ensureMapData,
  formatVillageDisplay,
} from "../services/map-data";
import { recordAction } from "../services/action-history";
import { updateGlobalMessage } from "../services/defense-message";
import { parseAndValidateCoords } from "./validation";
import { ActionContext, DefActionInput, DefActionResult } from "./types";
import { errors } from "./messages";
import { formatTroops, clipNote } from "../utils/format";
import { checkPermission } from "./permissions";

/**
 * Execute the "stack" action - create a stack defense request.
 *
 * This is the centralized business logic. All interfaces (slash, buttons, modals)
 * call this function after parsing their inputs.
 */
export async function executeStackAction(
  context: ActionContext,
  input: DefActionInput,
): Promise<DefActionResult> {
  const { guildId, scope, config, client, userId } = context;
  const { coords: coordsInput, troopsNeeded } = input;
  const message = clipNote(input.message);

  const denied = checkPermission(context, "request");
  if (denied) return { success: false, error: denied };

  // 1. Parse and validate coordinates
  const coordsResult = parseAndValidateCoords(coordsInput);
  if (!coordsResult.success) {
    return { success: false, error: coordsResult.error };
  }
  const { x, y } = coordsResult;

  // 2. Ensure map data is available
  const dataReady = await ensureMapData(config.serverKey!);
  if (!dataReady) {
    return {
      success: false,
      error: errors.mapUnavailable(),
    };
  }

  // 3. Get village info (may be null for new/unknown villages)
  const village = await getVillageAt(config.serverKey!, x, y);

  // 4-5. Add the request and record the action atomically
  const saved = transaction(() => {
    const result = addRequest(
      scope,
      x,
      y,
      troopsNeeded,
      message,
      userId,
    );
    if ("error" in result) {
      return { ok: false as const, error: result.error };
    }

    const actionId = recordAction(scope, {
      type: "DEF_ADD",
      userId,
      coords: { x, y },
      requestId: result.requestId,
      data: {
        troopsNeeded,
        message,
      },
    });
    return { ok: true as const, requestId: result.requestId, actionId };
  });
  if (!saved.ok) {
    return { success: false, error: saved.error };
  }
  const { requestId, actionId } = saved;

  // 6. Build action text
  const villageDisplay = village
    ? formatVillageDisplay(config.serverKey!, village)
    : `(${x}|${y}) Unknown/new village`;
  const allianceInfo = village?.allianceName
    ? ` [${village.allianceName}]`
    : "";
  const actionText = `<@${userId}> created request #${requestId}: ${villageDisplay}${allianceInfo} - needs ${formatTroops(troopsNeeded)} troops`;
  const confirmText = `✅ Created request #${requestId}: ${villageDisplay}${allianceInfo}. Needs **${formatTroops(troopsNeeded)}** troops.`;

  // 7. Update the global message and post the audit line
  try {
    await updateGlobalMessage(client, scope, { text: actionText, undoId: actionId });
  } catch (error) {
    console.error("[Stack] stack panel:", error);
  }

  return {
    success: true,
    actionId,
    actionText,
    confirmText,
    requestId,
    villageName: village?.villageName ?? "Unknown/new village",
    playerName: village?.playerName ?? "Unknown",
    allianceName: village?.allianceName,
    coords: { x, y },
  };
}
