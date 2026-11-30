import {
  ChatInputCommandInteraction,
  AutocompleteInteraction,
  MessageFlags,
} from "discord.js";
import { Command } from "../types";
import { getAllPlayers } from "../services/player-accounts";
import { filterChoices } from "../utils/choices";
import { guildCommand, requireGuild } from "./shared";
import { getGuildConfig } from "../config/guild-config";
import { buildActionContext } from "../actions/context";
import { runInScope } from "../actions/queue";
import { success } from "../actions/messages";
import {
  executeAccountLinkAction,
  executeAccountRenameAction,
  executeAccountReminderPostAction,
  executeAccountUnlinkAction,
} from "../actions/account.action";

export const accountCommand: Command = {
  topic: "you",
  summary: "Link your Discord user to your in-game account",
  data: guildCommand("account", "Link your Discord user to your in-game account")
    .addSubcommand((sub) =>
      sub
        .setName("link")
        .setDescription("Link an in-game account to yourself, or to another member")
        .addStringOption((opt) =>
          opt.setName("name").setDescription("In-game player name").setRequired(true).setMaxLength(50)
        )
        .addUserOption((opt) =>
          opt.setName("user").setDescription("Link the account to this member instead of yourself")
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("unlink")
        .setDescription("Remove the link between a Discord user and an in-game account")
        .addUserOption((opt) =>
          opt.setName("user").setDescription("Unlink this member instead of yourself")
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("rename")
        .setDescription("Rename an in-game account everywhere it is stored (admin)")
        .addStringOption((opt) =>
          opt.setName("old").setDescription("Current in-game name").setRequired(true).setAutocomplete(true)
        )
        .addStringOption((opt) =>
          opt.setName("new").setDescription("New in-game name").setRequired(true).setMaxLength(50)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("reminder")
        .setDescription("Post the account-link reminder with Add / Not playing buttons here (admin)")
    ),

  async autocomplete(interaction: AutocompleteInteraction): Promise<void> {
    const guildId = interaction.guildId;
    if (!guildId) {
      await interaction.respond([]);
      return;
    }
    const choices = getAllPlayers(guildId).map((p) => ({ name: p.name, value: p.name }));
    await interaction.respond(filterChoices(choices, interaction.options.getFocused()));
  },

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const guildId = await requireGuild(interaction);
    if (!guildId) return;
    const scope = { guildId };
    const context = buildActionContext(interaction, scope, getGuildConfig(guildId));

    switch (interaction.options.getSubcommand()) {
      case "link": {
        const result = await runInScope(scope, () =>
          executeAccountLinkAction(context, {
            name: interaction.options.getString("name", true),
            userId: interaction.options.getUser("user")?.id,
          })
        );
        await interaction.reply({ content: result.success ? result.confirmText : result.error, flags: MessageFlags.Ephemeral });
        return;
      }
      case "unlink": {
        const result = await runInScope(scope, () =>
          executeAccountUnlinkAction(context, { userId: interaction.options.getUser("user")?.id })
        );
        await interaction.reply({ content: result.success ? result.confirmText : result.error, flags: MessageFlags.Ephemeral });
        return;
      }
      case "rename": {
        const result = await runInScope(scope, () =>
          executeAccountRenameAction(context, {
            oldName: interaction.options.getString("old", true),
            newName: interaction.options.getString("new", true),
          })
        );
        await interaction.reply({ content: result.success ? result.confirmText : result.error, flags: MessageFlags.Ephemeral });
        return;
      }
      case "reminder": {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const result = await runInScope(scope, () =>
          executeAccountReminderPostAction(context, { channelId: interaction.channelId })
        );
        await interaction.editReply({ content: result.success ? success.accountReminderPostedHere() : result.error });
        return;
      }
    }
  },
};
