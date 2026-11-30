import { AutocompleteInteraction, ChatInputCommandInteraction, MessageFlags } from "discord.js";
import { Command } from "../types";
import { getAllPlayers } from "../services/player-accounts";
import { getGuildConfig } from "../config/guild-config";
import { buildActionContext } from "../actions/context";
import { runInScope } from "../actions/queue";
import { executeSitterAddAction, executeSitterRemoveAction } from "../actions/account.action";
import { guildCommand, requireGuild } from "./shared";
import { filterChoices } from "../utils/choices";

export const sitterCommand: Command = {
  topic: "you",
  summary: "Tell the bot which accounts you sit",
  data: guildCommand("sitter", "Tell the bot which accounts you sit")
    .addSubcommand((subcommand) =>
      subcommand
        .setName("set")
        .setDescription("Mark yourself as a sitter for one or more players")
        .addStringOption((option) =>
          option
            .setName("names")
            .setDescription("Player names, comma-separated, for example: Player1, Player2")
            .setRequired(true)
            .setAutocomplete(true)
        )
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("del")
        .setDescription("Stop being a sitter for one or more players")
        .addStringOption((option) =>
          option
            .setName("names")
            .setDescription("Player names, comma-separated, for example: Player1, Player2")
            .setRequired(true)
            .setAutocomplete(true)
        )
    ),

  async autocomplete(interaction: AutocompleteInteraction): Promise<void> {
    const guildId = interaction.guildId;
    if (!guildId) {
      await interaction.respond([]);
      return;
    }
    // Complete the last comma-separated token; keep the earlier ones as typed.
    const typed = interaction.options.getFocused();
    const parts = typed.split(",");
    const last = parts.pop() ?? "";
    const prefix = parts.map((p) => p.trim()).filter(Boolean);
    const choices = getAllPlayers(guildId)
      .map((p) => p.name)
      .filter((name) => !prefix.includes(name))
      .map((name) => ({ name, value: name }));
    await interaction.respond(
      filterChoices(choices, last).map((c) => {
        const value = [...prefix, c.value].join(", ");
        return { name: value.length > 100 ? c.name : value, value: value.slice(0, 100) };
      })
    );
  },

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const guildId = await requireGuild(interaction);
    if (!guildId) return;

    const scope = { guildId };
    const context = buildActionContext(interaction, scope, getGuildConfig(guildId));
    const names = parseNames(interaction.options.getString("names", true));
    const result = await runInScope(scope, () =>
      interaction.options.getSubcommand() === "set"
        ? executeSitterAddAction(context, { names })
        : executeSitterRemoveAction(context, { names })
    );
    await interaction.reply({ content: result.success ? result.confirmText : result.error, flags: MessageFlags.Ephemeral });
  },
};

function parseNames(input: string): string[] {
  return input
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}
