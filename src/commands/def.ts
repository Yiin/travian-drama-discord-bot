import {
  ChatInputCommandInteraction,
  MessageFlags,
} from "discord.js";
import { Command } from "../types";
import { getScopeConfig } from "../config/guild-config";
import {
  executeDefCallRequestAction,
  executeDefCallSentAction,
  executeDefCallCloseAction,
  executeDefCallEditAction,
} from "../actions";
import { getRequestByChannelId } from "../services/def-calls";
import { withRetry } from "../utils/retry";
import { errors, confirmationEdit, asConfirm, channelUrl, failEdit } from "../actions/messages";
import { guildCommand, requireScope } from "./shared";
import { buildActionContext } from "../actions/context";
import { runInScope } from "../actions/queue";

export const defCommand: Command = {
  topic: "defense",
  summary: "Defense calls: one thread per incoming attack, report troops inside it",
  data: guildCommand("def", "Defense calls: open a thread for an incoming attack")
    .addSubcommand((sub) =>
      sub
        .setName("request")
        .setDescription("Open a defense thread for an incoming attack")
        .addStringOption((opt) =>
          opt.setName("coords").setDescription("Village coordinates, for example 123|456").setRequired(true)
        )
        .addStringOption((opt) =>
          opt
            .setName("landing")
            .setDescription("When the attack lands: HH:MM, HH:MM:SS, or the Travian text")
            .setRequired(true)
        )
        .addStringOption((opt) =>
          opt.setName("note").setDescription("Short note, for example: WW from the north").setMaxLength(200)
        )
        .addIntegerOption((opt) =>
          opt
            .setName("limit")
            .setDescription("Troop limit; the thread is marked ✅ when reached")
            .setMinValue(1)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("sent")
        .setDescription("Report troops you sent (use inside the defense thread)")
        .addIntegerOption((opt) =>
          opt.setName("troops").setDescription("How many troops you sent").setRequired(true).setMinValue(1)
        )
        .addUserOption((opt) =>
          opt.setName("for").setDescription("Credit another member instead of yourself")
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("edit")
        .setDescription("Fix your reported troops in this defense thread (0 removes them)")
        .addIntegerOption((opt) =>
          opt.setName("troops").setDescription("Correct total of troops you sent").setRequired(true).setMinValue(0)
        )
        .addUserOption((opt) =>
          opt.setName("for").setDescription("Fix another member's total instead of yours")
        )
    )
    .addSubcommand((sub) => sub.setName("close").setDescription("Close this defense call and archive the thread")),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const scope = await requireScope(interaction);
    if (!scope) return;

    const context = buildActionContext(interaction, scope, getScopeConfig(scope));

    switch (interaction.options.getSubcommand()) {
      case "request": {
        await withRetry(() => interaction.deferReply({ flags: MessageFlags.Ephemeral }));
        const result = await runInScope(context.scope, () => executeDefCallRequestAction(context, {
          coords: interaction.options.getString("coords", true),
          landing: interaction.options.getString("landing", true),
          comment: interaction.options.getString("note") ?? undefined,
          troopsNeeded: interaction.options.getInteger("limit") ?? undefined,
        }));
        if (!result.success) {
          await interaction.editReply(failEdit(result.error, interaction));
          return;
        }
        await interaction.editReply(
          confirmationEdit(result.confirmText ?? asConfirm(result.actionText), {
            actionId: result.actionId,
            panelUrl: channelUrl(scope.guildId, result.channelId),
            panelLabel: "Open thread",
          })
        );
        return;
      }
      case "sent": {
        const requestData = getRequestByChannelId(scope, interaction.channelId);
        if (!requestData) {
          await interaction.reply({ content: errors.notInThread("defense"), flags: MessageFlags.Ephemeral });
          return;
        }
        const creditUser = interaction.options.getUser("for");
        await withRetry(() => interaction.deferReply({ flags: MessageFlags.Ephemeral }));
        const result = await runInScope(context.scope, () => executeDefCallSentAction(context, {
          requestId: requestData.requestId,
          troops: interaction.options.getInteger("troops", true),
          creditUserId: creditUser?.id,
        }));
        if (!result.success) {
          await interaction.editReply(failEdit(result.error, interaction));
          return;
        }
        await interaction.editReply(
          confirmationEdit(result.confirmText ?? asConfirm(result.actionText), { actionId: result.actionId })
        );
        return;
      }
      case "edit": {
        const requestData = getRequestByChannelId(scope, interaction.channelId);
        if (!requestData) {
          await interaction.reply({ content: errors.notInThread("defense"), flags: MessageFlags.Ephemeral });
          return;
        }
        await withRetry(() => interaction.deferReply({ flags: MessageFlags.Ephemeral }));
        const result = await runInScope(context.scope, () => executeDefCallEditAction(context, {
          requestId: requestData.requestId,
          troops: interaction.options.getInteger("troops", true),
          creditUserId: interaction.options.getUser("for")?.id,
        }));
        if (!result.success) {
          await interaction.editReply(failEdit(result.error, interaction));
          return;
        }
        await interaction.editReply(
          confirmationEdit(result.confirmText ?? asConfirm(result.actionText), { actionId: result.actionId })
        );
        return;
      }
      case "close": {
        const requestData = getRequestByChannelId(scope, interaction.channelId);
        if (!requestData) {
          await interaction.reply({ content: errors.notInThread("defense"), flags: MessageFlags.Ephemeral });
          return;
        }
        await withRetry(() => interaction.deferReply({ flags: MessageFlags.Ephemeral }));
        const result = await runInScope(context.scope, () => executeDefCallCloseAction(
          context,
          { requestId: requestData.requestId },
          {
            // Reply before the thread archives; edits inside an archived thread are rejected
            onClosed: async (closed) => {
              await interaction.editReply(
                confirmationEdit(closed.confirmText ?? asConfirm(closed.actionText), { actionId: closed.actionId })
              );
            },
          }
        ));
        if (!result.success) {
          await interaction.editReply(failEdit(result.error, interaction));
        }
        return;
      }
    }
  },
};
