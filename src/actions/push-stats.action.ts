import { editGlobalStats, transferGlobalStats } from "../services/push-stats";
import { formatResources } from "../utils/format";
import { checkConfigAdmin } from "./permissions";
import { ActionContext, PlainActionResult } from "./types";

/** Set a player's push total (`/push stats edit`). Config admins only; not undoable. */
export function executePushStatsEditAction(
  context: ActionContext,
  input: { playerName: string; amount: number }
): PlainActionResult<{ previousAmount: number }> {
  const denied = checkConfigAdmin(context);
  if (denied) return { success: false, error: denied };
  const result = editGlobalStats(context.scope, input.playerName, input.amount);
  if (!result.success) return { success: false, error: result.error! };
  const previousAmount = result.previousAmount!;
  return {
    success: true,
    previousAmount,
    confirmText: `✅ Changed **${input.playerName}** global stats: **${formatResources(previousAmount)}** → **${formatResources(input.amount)}**.`,
  };
}

/** Move one player's push total onto another (`/push stats transfer`). Config admins only; not undoable. */
export function executePushStatsTransferAction(
  context: ActionContext,
  input: { from: string; to: string }
): PlainActionResult<{ transferredAmount: number }> {
  const denied = checkConfigAdmin(context);
  if (denied) return { success: false, error: denied };
  const result = transferGlobalStats(context.scope, input.from, input.to);
  if (!result.success) return { success: false, error: result.error! };
  const transferredAmount = result.transferredAmount!;
  return {
    success: true,
    transferredAmount,
    confirmText: `✅ Transferred **${input.from}** stats to **${input.to}** (**${formatResources(transferredAmount)}**).`,
  };
}
