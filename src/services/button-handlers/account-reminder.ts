import {
  ButtonInteraction,
  ModalSubmitInteraction,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  LabelBuilder,
  MessageFlags,
} from "discord.js";
import { ACCOUNT_LINK_BUTTON_PREFIX, errors, success } from "../../actions/messages";
import { getAccountForUser } from "../player-accounts";
import { getGuildConfig } from "../../config/guild-config";
import { buildActionContext } from "../../actions/context";
import { runInScope } from "../../actions/queue";
import { executeAccountLinkAction, executeAccountNotPlayingAction } from "../../actions/account.action";

export const ACCOUNT_REMINDER_ADD_BUTTON_ID = "account_reminder_add_button";
export const ACCOUNT_REMINDER_SKIP_BUTTON_ID = "account_reminder_skip_button";
export const ACCOUNT_REMINDER_MODAL_ID = "account_reminder_modal";
export const ACCOUNT_REMINDER_NAME_INPUT_ID = "account_reminder_name_input";

export async function handleAccountReminderAddButton(
  interaction: ButtonInteraction
): Promise<void> {
  const guildId = interaction.guildId;
  if (!guildId) {
    await interaction.reply({
      content: errors.guildOnly(),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const existing = getAccountForUser(guildId, interaction.user.id);

  // `account_link:<command path>` buttons on errors carry the command to retry after linking.
  const retry = interaction.customId.startsWith(ACCOUNT_LINK_BUTTON_PREFIX)
    ? interaction.customId.slice(ACCOUNT_LINK_BUTTON_PREFIX.length)
    : "";

  const modal = new ModalBuilder()
    .setCustomId(retry ? `${ACCOUNT_REMINDER_MODAL_ID}:${retry}` : ACCOUNT_REMINDER_MODAL_ID)
    .setTitle("Link in-game account");

  const nameInput = new TextInputBuilder()
    .setCustomId(ACCOUNT_REMINDER_NAME_INPUT_ID)
    .setStyle(TextInputStyle.Short)
    .setPlaceholder("Player name")
    .setRequired(true)
    .setMaxLength(50);

  if (existing) {
    nameInput.setValue(existing);
  }

  const nameLabel = new LabelBuilder()
    .setLabel("In-game account name")
    .setDescription("Exactly as it appears in Travian")
    .setTextInputComponent(nameInput);

  modal.addLabelComponents(nameLabel);

  await interaction.showModal(modal);
}

export async function handleAccountReminderModal(
  interaction: ModalSubmitInteraction
): Promise<void> {
  const guildId = interaction.guildId;
  if (!guildId) {
    await interaction.reply({
      content: errors.guildOnly(),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const inGameName = interaction.fields.getTextInputValue(ACCOUNT_REMINDER_NAME_INPUT_ID).trim();
  if (!inGameName) {
    await interaction.reply({ content: errors.enterPlayerName(), flags: MessageFlags.Ephemeral });
    return;
  }

  const retry = interaction.customId.includes(":")
    ? interaction.customId.slice(interaction.customId.indexOf(":") + 1)
    : "";

  const scope = { guildId };
  const context = buildActionContext(interaction, scope, getGuildConfig(guildId));
  const result = await runInScope(scope, () => executeAccountLinkAction(context, { name: inGameName }));
  await interaction.reply({
    content: result.success ? success.accountLinkedViaButton(result.previousName, result.name, retry) : result.error,
    flags: MessageFlags.Ephemeral,
  });
}

export async function handleAccountReminderSkipButton(
  interaction: ButtonInteraction
): Promise<void> {
  const guildId = interaction.guildId;
  if (!guildId) {
    await interaction.reply({
      content: errors.guildOnly(),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const scope = { guildId };
  const context = buildActionContext(interaction, scope, getGuildConfig(guildId));
  const result = await runInScope(scope, () => executeAccountNotPlayingAction(context));
  await interaction.reply({ content: result.success ? result.confirmText : result.error, flags: MessageFlags.Ephemeral });
}
