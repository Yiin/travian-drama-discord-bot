import {
  ButtonInteraction,
  ModalSubmitInteraction,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  LabelBuilder,
} from "discord.js";
import { getScopeConfig } from "../../config/guild-config";
import { resolveScope, Scope } from "../../config/scope";
import { getScoutRequestByMessageId, ScoutRequest } from "../scout-requests";
import { errors, success } from "../../actions/messages";
import { buildActionContext } from "../../actions/context";
import { runInScope } from "../../actions/queue";
import { executeScoutGoingAction, executeScoutResultAction } from "../../actions/scout.action";
import {
  SCOUT_GOING_BUTTON_ID,
  SCOUT_GOING_MODAL_ID,
  SCOUT_TIME_INPUT_ID,
  SCOUT_RESULT_BUTTON_ID,
  SCOUT_RESULT_MODAL_ID,
  SCOUT_REPORT_INPUT_ID,
} from "./scout-ids";

export { markScoutMessageAsDoneById } from "../../actions/scout.action";
export {
  SCOUT_GOING_BUTTON_ID,
  SCOUT_GOING_MODAL_ID,
  SCOUT_TIME_INPUT_ID,
  SCOUT_RESULT_BUTTON_ID,
  SCOUT_RESULT_MODAL_ID,
  SCOUT_REPORT_INPUT_ID,
};

/** Card buttons carry no suffix; retry buttons on ephemeral replies carry `:<messageId>`. */
function targetMessageId(interaction: ButtonInteraction): string {
  const [, suffix] = interaction.customId.split(":");
  return suffix || interaction.message.id;
}

async function openScoutOrReply(
  interaction: ButtonInteraction | ModalSubmitInteraction,
  messageId: string
): Promise<{ scope: Scope; request: ScoutRequest } | null> {
  const scope = await resolveScope(interaction);
  if (!scope) {
    await interaction.reply({ content: errors.guildOnly(), flags: MessageFlags.Ephemeral });
    return null;
  }
  const request = getScoutRequestByMessageId(scope, messageId);
  if (!request) {
    await interaction.reply({ content: errors.notFound("scout request"), flags: MessageFlags.Ephemeral });
    return null;
  }
  if (request.status === "done") {
    await interaction.reply({ content: errors.scoutDone(), flags: MessageFlags.Ephemeral });
    return null;
  }
  return { scope, request };
}

// --- I'm going ---

export async function handleScoutGoingButton(interaction: ButtonInteraction): Promise<void> {
  const messageId = targetMessageId(interaction);
  const ctx = await openScoutOrReply(interaction, messageId);
  if (!ctx) return;

  const modal = new ModalBuilder()
    .setCustomId(`${SCOUT_GOING_MODAL_ID}:${messageId}`)
    .setTitle("I'm going to scout");

  const timeInput = new TextInputBuilder()
    .setCustomId(SCOUT_TIME_INPUT_ID)
    .setPlaceholder("12:30")
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(10);

  const timeLabel = new LabelBuilder()
    .setLabel("Landing time")
    .setDescription("Server time when your scouts arrive, for example 12:30 or 12:30:45")
    .setTextInputComponent(timeInput);

  modal.addLabelComponents(timeLabel);
  await interaction.showModal(modal);
}

export async function handleScoutGoingModal(interaction: ModalSubmitInteraction): Promise<void> {
  const [, messageId] = interaction.customId.split(":");
  if (!messageId) {
    await interaction.reply({ content: errors.notFound("scout request"), flags: MessageFlags.Ephemeral });
    return;
  }
  const ctx = await openScoutOrReply(interaction, messageId);
  if (!ctx) return;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const context = buildActionContext(interaction, ctx.scope, getScopeConfig(ctx.scope));
  const result = await runInScope(ctx.scope, () =>
    executeScoutGoingAction(context, {
      scoutId: ctx.request.id,
      time: interaction.fields.getTextInputValue(SCOUT_TIME_INPUT_ID),
      displayName: interaction.user.displayName,
    })
  );
  await interaction.editReply({ content: result.success ? result.confirmText : result.error });
}

// --- Report result ---

function buildResultModal(messageId: string): ModalBuilder {
  const modal = new ModalBuilder()
    .setCustomId(`${SCOUT_RESULT_MODAL_ID}:${messageId}`)
    .setTitle("Scout result");

  const linkInput = new TextInputBuilder()
    .setCustomId(SCOUT_REPORT_INPUT_ID)
    .setPlaceholder("https://ts31.x3.europe.travian.com/report?id=…")
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(500);

  const linkLabel = new LabelBuilder()
    .setLabel("Report link")
    .setDescription("Paste the in-game report URL")
    .setTextInputComponent(linkInput);

  modal.addLabelComponents(linkLabel);
  return modal;
}

export async function handleScoutResultButton(interaction: ButtonInteraction): Promise<void> {
  const messageId = targetMessageId(interaction);
  const ctx = await openScoutOrReply(interaction, messageId);
  if (!ctx) return;
  await interaction.showModal(buildResultModal(messageId));
}

export async function handleScoutResultModal(interaction: ModalSubmitInteraction): Promise<void> {
  const [, messageId] = interaction.customId.split(":");
  if (!messageId) {
    await interaction.reply({ content: errors.notFound("scout request"), flags: MessageFlags.Ephemeral });
    return;
  }
  const ctx = await openScoutOrReply(interaction, messageId);
  if (!ctx) return;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const link = interaction.fields.getTextInputValue(SCOUT_REPORT_INPUT_ID);
  const context = buildActionContext(interaction, ctx.scope, getScopeConfig(ctx.scope));
  const result = await runInScope(ctx.scope, () => executeScoutResultAction(context, { scoutId: ctx.request.id, link }));
  if (result.success) {
    await interaction.editReply({ content: success.scoutResultSaved() });
    return;
  }
  const retry = new ButtonBuilder()
    .setCustomId(`${SCOUT_RESULT_BUTTON_ID}:${messageId}`)
    .setLabel("Try again")
    .setStyle(ButtonStyle.Primary);
  await interaction.editReply({
    content: result.error,
    components: result.error === errors.notReportLink() ? [new ActionRowBuilder<ButtonBuilder>().addComponents(retry)] : [],
  });
}
