import {
  ButtonInteraction,
  ModalSubmitInteraction,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  LabelBuilder,
  MessageFlags,
  UserSelectMenuBuilder,
} from "discord.js";
import { getScopeConfig } from "../../config/guild-config";
import { parseTroopCount } from "../../utils/parse-number";
import { getRequestByChannelId } from "../def-calls";
import { executeDefCallRequestAction } from "../../actions/def-call-request.action";
import { executeDefCallSentAction } from "../../actions/def-call-sent.action";
import { executeDefCallCloseAction } from "../../actions/def-call-close.action";
import { executeDefCallEditAction } from "../../actions/def-call-edit.action";
import { getAccountForUser } from "../player-accounts";
import {
  DEFCALL_REQUEST_BUTTON_ID,
  DEFCALL_REQUEST_MODAL_ID,
  DEFCALL_SENT_BUTTON_ID,
  DEFCALL_SENT_MODAL_ID,
  DEFCALL_CLOSE_BUTTON_ID,
  DEFCALL_COORDS_INPUT_ID,
  DEFCALL_LANDING_INPUT_ID,
  DEFCALL_COMMENT_INPUT_ID,
  DEFCALL_NEEDED_INPUT_ID,
  DEFCALL_TROOPS_INPUT_ID,
  DEFCALL_SENT_FOR_BUTTON_ID,
  DEFCALL_SENT_FOR_SELECT_ID,
  DEFCALL_EDIT_BUTTON_ID,
  DEFCALL_EDIT_MODAL_ID,
} from "./def-call-ids";
import { formatTroops } from "../../utils/format";
import { errors, failEdit } from "../../actions/messages";
import { confirmationEdit, asConfirm, channelUrl } from "../../actions/messages";
import { buildActionContext } from "../../actions/context";
import { checkPermission } from "../../actions/permissions";
import { resolveScope } from "../../config/scope";
import { runInScope } from "../../actions/queue";

export {
  DEFCALL_REQUEST_BUTTON_ID,
  DEFCALL_REQUEST_MODAL_ID,
  DEFCALL_SENT_BUTTON_ID,
  DEFCALL_SENT_MODAL_ID,
  DEFCALL_CLOSE_BUTTON_ID,
  DEFCALL_COORDS_INPUT_ID,
  DEFCALL_LANDING_INPUT_ID,
  DEFCALL_COMMENT_INPUT_ID,
  DEFCALL_NEEDED_INPUT_ID,
  DEFCALL_TROOPS_INPUT_ID,
  DEFCALL_SENT_FOR_BUTTON_ID,
  DEFCALL_SENT_FOR_SELECT_ID,
  DEFCALL_EDIT_BUTTON_ID,
  DEFCALL_EDIT_MODAL_ID,
};

export async function handleDefCallRequestButton(
  interaction: ButtonInteraction
): Promise<void> {
  const scope = await resolveScope(interaction);
  if (!scope) {
    await interaction.reply({
      content: errors.guildOnly(),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const denied = checkPermission(buildActionContext(interaction, scope, getScopeConfig(scope)), "request");
  if (denied) {
    await interaction.reply({ content: denied, flags: MessageFlags.Ephemeral });
    return;
  }

  const modal = new ModalBuilder()
    .setCustomId(DEFCALL_REQUEST_MODAL_ID)
    .setTitle("Request defense");

  const coordsInput = new TextInputBuilder()
    .setCustomId(DEFCALL_COORDS_INPUT_ID)
    .setStyle(TextInputStyle.Short)
    .setPlaceholder("123|456")
    .setRequired(true)
    .setMaxLength(20);
  const coordsLabel = new LabelBuilder()
    .setLabel("Coordinates")
    .setDescription("Village under attack, for example 123|456 or -45|89")
    .setTextInputComponent(coordsInput);

  const landingInput = new TextInputBuilder()
    .setCustomId(DEFCALL_LANDING_INPUT_ID)
    .setStyle(TextInputStyle.Short)
    .setPlaceholder("12:30:45")
    .setRequired(true)
    .setMaxLength(60);
  const landingLabel = new LabelBuilder()
    .setLabel("Landing time")
    .setDescription("Server time, for example 12:30 or 12:30:45, or paste the Travian text")
    .setTextInputComponent(landingInput);

  const commentInput = new TextInputBuilder()
    .setCustomId(DEFCALL_COMMENT_INPUT_ID)
    .setStyle(TextInputStyle.Paragraph)
    .setPlaceholder("WW from the north")
    .setRequired(false)
    .setMaxLength(200);
  const commentLabel = new LabelBuilder()
    .setLabel("Note (optional)")
    .setDescription("What is coming, for example: WW from the north, 3 waves")
    .setTextInputComponent(commentInput);

  const neededInput = new TextInputBuilder()
    .setCustomId(DEFCALL_NEEDED_INPUT_ID)
    .setStyle(TextInputStyle.Short)
    .setPlaceholder("10000")
    .setRequired(false)
    .setMaxLength(10);
  const neededLabel = new LabelBuilder()
    .setLabel("Troop limit (optional)")
    .setDescription("The card turns green once this many troops are reported, for example 10000")
    .setTextInputComponent(neededInput);

  modal.addLabelComponents(coordsLabel, landingLabel, commentLabel, neededLabel);

  await interaction.showModal(modal);
}

export async function handleDefCallRequestModal(
  interaction: ModalSubmitInteraction
): Promise<void> {
  const scope = await resolveScope(interaction);
  if (!scope) {
    await interaction.reply({
      content: errors.guildOnly(),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const config = getScopeConfig(scope);
  const coords = interaction.fields.getTextInputValue(DEFCALL_COORDS_INPUT_ID);
  const landing = interaction.fields.getTextInputValue(DEFCALL_LANDING_INPUT_ID);
  const comment = interaction.fields.getTextInputValue(DEFCALL_COMMENT_INPUT_ID) || undefined;
  const neededRaw = interaction.fields.getTextInputValue(DEFCALL_NEEDED_INPUT_ID);
  const troopsNeeded = parseTroopCount(neededRaw) ?? undefined;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (neededRaw.trim() && troopsNeeded === undefined) {
    await interaction.editReply({
      content: errors.invalidCount("troops for the limit"),
    });
    return;
  }

  const result = await runInScope(scope, () => executeDefCallRequestAction(
    buildActionContext(interaction, scope, config),
    { coords, landing, comment, troopsNeeded }
  ));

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
}

function buildSentModal(request: { troopsSent: number; troopsNeeded?: number }): ModalBuilder {
  const modal = new ModalBuilder()
    .setCustomId(DEFCALL_SENT_MODAL_ID)
    .setTitle("Report sent troops");

  const current = request.troopsNeeded
    ? `Current: ${formatTroops(request.troopsSent)} / ${formatTroops(request.troopsNeeded)}`
    : `Current: ${formatTroops(request.troopsSent)} sent`;

  const troopsInput = new TextInputBuilder()
    .setCustomId(DEFCALL_TROOPS_INPUT_ID)
    .setStyle(TextInputStyle.Short)
    .setPlaceholder("5000")
    .setRequired(true)
    .setMaxLength(10);
  const troopsLabel = new LabelBuilder()
    .setLabel("Troops sent")
    .setDescription(`Whole number. ${current}`)
    .setTextInputComponent(troopsInput);

  const forSelect = new UserSelectMenuBuilder()
    .setCustomId(DEFCALL_SENT_FOR_SELECT_ID)
    .setPlaceholder("Pick a member…")
    .setMinValues(0)
    .setMaxValues(1)
    .setRequired(false);
  const forLabel = new LabelBuilder()
    .setLabel("Sent by")
    .setDescription("Leave empty if you sent them yourself")
    .setUserSelectMenuComponent(forSelect);

  modal.addLabelComponents(troopsLabel, forLabel);
  return modal;
}

/** Both "I sent troops" and "Sent for someone" open the same modal. */
export async function handleDefCallSentButton(
  interaction: ButtonInteraction
): Promise<void> {
  const scope = await resolveScope(interaction);
  if (!scope) {
    await interaction.reply({
      content: errors.guildOnly(),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const requestData = getRequestByChannelId(scope, interaction.channelId);
  if (!requestData) {
    await interaction.reply({
      content: errors.notInThread("defense"),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (requestData.request.closed) {
    await interaction.reply({
      content: errors.defCallClosed(),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.showModal(buildSentModal(requestData.request));
}

export async function handleDefCallSentModal(
  interaction: ModalSubmitInteraction
): Promise<void> {
  const scope = await resolveScope(interaction);
  if (!scope) {
    await interaction.reply({
      content: errors.guildOnly(),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const channelId = interaction.channelId;
  if (!channelId) {
    await interaction.reply({
      content: "Failed to identify the channel.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const requestData = getRequestByChannelId(scope, channelId);
  if (!requestData) {
    await interaction.reply({
      content: errors.notInThread("defense"),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const troopsInput = interaction.fields.getTextInputValue(DEFCALL_TROOPS_INPUT_ID);
  const troops = parseTroopCount(troopsInput);
  if (troops === null) {
    await interaction.reply({
      content: errors.invalidCount("troops"),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const sentBy = interaction.fields.getSelectedUsers(DEFCALL_SENT_FOR_SELECT_ID, false)?.first();

  const config = getScopeConfig(scope);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const result = await runInScope(scope, () => executeDefCallSentAction(
    buildActionContext(interaction, scope, config),
    { requestId: requestData.requestId, troops, creditUserId: sentBy?.id }
  ));

  if (!result.success) {
    await interaction.editReply(failEdit(result.error, interaction));
    return;
  }

  await interaction.editReply(
    confirmationEdit(result.confirmText ?? asConfirm(result.actionText), { actionId: result.actionId })
  );
}

function buildEditModal(request: { troopsSent: number; troopsNeeded?: number }, ownTroops?: number): ModalBuilder {
  const modal = new ModalBuilder()
    .setCustomId(DEFCALL_EDIT_MODAL_ID)
    .setTitle("Edit reported troops");

  const total = request.troopsNeeded
    ? `${formatTroops(request.troopsSent)} / ${formatTroops(request.troopsNeeded)}`
    : formatTroops(request.troopsSent);

  const troopsInput = new TextInputBuilder()
    .setCustomId(DEFCALL_TROOPS_INPUT_ID)
    .setStyle(TextInputStyle.Short)
    .setPlaceholder("2000")
    .setRequired(true)
    .setMaxLength(10);
  if (ownTroops !== undefined) troopsInput.setValue(String(ownTroops));
  const troopsLabel = new LabelBuilder()
    .setLabel("Correct total")
    .setDescription(`Replaces the reported total. 0 removes it. Call total: ${total}`)
    .setTextInputComponent(troopsInput);

  const forSelect = new UserSelectMenuBuilder()
    .setCustomId(DEFCALL_SENT_FOR_SELECT_ID)
    .setPlaceholder("Pick a member…")
    .setMinValues(0)
    .setMaxValues(1)
    .setRequired(false);
  const forLabel = new LabelBuilder()
    .setLabel("Member")
    .setDescription("Leave empty to fix your own total")
    .setUserSelectMenuComponent(forSelect);

  modal.addLabelComponents(troopsLabel, forLabel);
  return modal;
}

export async function handleDefCallEditButton(
  interaction: ButtonInteraction
): Promise<void> {
  const scope = await resolveScope(interaction);
  if (!scope) {
    await interaction.reply({ content: errors.guildOnly(), flags: MessageFlags.Ephemeral });
    return;
  }

  const requestData = getRequestByChannelId(scope, interaction.channelId);
  if (!requestData) {
    await interaction.reply({ content: errors.notInThread("defense"), flags: MessageFlags.Ephemeral });
    return;
  }
  if (requestData.request.closed) {
    await interaction.reply({ content: errors.defCallClosed(), flags: MessageFlags.Ephemeral });
    return;
  }

  const ownAccount = getAccountForUser(scope.guildId, interaction.user.id);
  const ownTroops = requestData.request.contributors.find((c) => c.accountName === ownAccount)?.troops;
  await interaction.showModal(buildEditModal(requestData.request, ownTroops));
}

export async function handleDefCallEditModal(
  interaction: ModalSubmitInteraction
): Promise<void> {
  const scope = await resolveScope(interaction);
  if (!scope) {
    await interaction.reply({ content: errors.guildOnly(), flags: MessageFlags.Ephemeral });
    return;
  }

  const requestData = interaction.channelId ? getRequestByChannelId(scope, interaction.channelId) : undefined;
  if (!requestData) {
    await interaction.reply({ content: errors.notInThread("defense"), flags: MessageFlags.Ephemeral });
    return;
  }

  const troopsInput = interaction.fields.getTextInputValue(DEFCALL_TROOPS_INPUT_ID);
  const troops = troopsInput.trim() === "0" ? 0 : parseTroopCount(troopsInput);
  if (troops === null) {
    await interaction.reply({ content: errors.invalidCount("troops"), flags: MessageFlags.Ephemeral });
    return;
  }
  const member = interaction.fields.getSelectedUsers(DEFCALL_SENT_FOR_SELECT_ID, false)?.first();

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const result = await runInScope(scope, () => executeDefCallEditAction(
    buildActionContext(interaction, scope, getScopeConfig(scope)),
    { requestId: requestData.requestId, troops, creditUserId: member?.id }
  ));

  if (!result.success) {
    await interaction.editReply(failEdit(result.error, interaction));
    return;
  }

  await interaction.editReply(
    confirmationEdit(result.confirmText ?? asConfirm(result.actionText), { actionId: result.actionId })
  );
}

export async function handleDefCallCloseButton(
  interaction: ButtonInteraction
): Promise<void> {
  const scope = await resolveScope(interaction);
  if (!scope) {
    await interaction.reply({
      content: errors.guildOnly(),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const channelId = interaction.channelId;
  const requestData = getRequestByChannelId(scope, channelId);
  if (!requestData) {
    await interaction.reply({
      content: errors.notInThread("defense"),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const config = getScopeConfig(scope);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const result = await runInScope(scope, () => executeDefCallCloseAction(
    buildActionContext(interaction, scope, config),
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
    try {
      await interaction.editReply(failEdit(result.error, interaction));
    } catch {
      // ignore
    }
  }
}
