import {
  ApplicationIntegrationType,
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  InteractionContextType,
  MessageFlags,
  SlashCommandBuilder,
  SlashCommandSubcommandBuilder,
} from "discord.js";
import { errors } from "../actions/messages";
import { resolveScope, Scope } from "../config/scope";
import { mapKeyForWorld, queryWorlds } from "../queries/stats";
import { resolveWorld, worldLabel } from "../services/worlds";

/** Every command runs inside a server, installed on the server. */
export function guildCommand(name: string, description: string): SlashCommandBuilder {
  return new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .setContexts(InteractionContextType.Guild)
    .setIntegrationTypes(ApplicationIntegrationType.GuildInstall);
}

/** Guild id of the interaction, or an ephemeral error and `null`. */
export async function requireGuild(interaction: ChatInputCommandInteraction): Promise<string | null> {
  if (interaction.guildId) return interaction.guildId;
  await interaction.reply({ content: errors.guildOnly(), flags: MessageFlags.Ephemeral });
  return null;
}

/** Confed of the channel the command ran in, or an ephemeral error and `null`. */
export async function requireScope(interaction: ChatInputCommandInteraction): Promise<Scope | null> {
  const scope = await resolveScope(interaction);
  if (scope) return scope;
  await interaction.reply({ content: errors.guildOnly(), flags: MessageFlags.Ephemeral });
  return null;
}

/** Adds the optional `world` option (with autocomplete) to a stats subcommand. */
export function withWorldOption(sub: SlashCommandSubcommandBuilder): SlashCommandSubcommandBuilder {
  return sub.addStringOption((opt) =>
    opt.setName("world").setDescription("Game world to show; leave empty for the current one").setAutocomplete(true)
  );
}

/** Autocomplete for the `world` option: the worlds this confed has stats in, current first. */
export async function respondWorldChoices(interaction: AutocompleteInteraction): Promise<void> {
  const scope = await resolveScope(interaction);
  if (!scope) {
    await interaction.respond([]);
    return;
  }
  const typed = interaction.options.getFocused().trim().toLowerCase();
  const choices = queryWorlds(scope)
    .filter((w) => w.label.toLowerCase().includes(typed))
    .slice(0, 25)
    .map((w) => ({ name: (w.current ? `${w.label} (current)` : w.label).slice(0, 100), value: w.id }));
  await interaction.respond(choices);
}

export interface PickedWorld {
  /** World id for the stats services. */
  id: string;
  /** "ts31.x3.europe, started Mar 2026". */
  label: string;
  /** Server key for village names and links; empty for a past world, whose map is gone. */
  mapKey: string | undefined;
}

/** The world the `world` option names, or the current world. Replies with the error and returns null when unknown. */
export async function readWorldOption(
  interaction: ChatInputCommandInteraction,
  scope: Scope
): Promise<PickedWorld | null> {
  const world = resolveWorld(scope, interaction.options.getString("world"));
  if (!world) {
    await interaction.reply({ content: errors.unknownWorld(), flags: MessageFlags.Ephemeral });
    return null;
  }
  return { id: world.id, label: worldLabel(world), mapKey: mapKeyForWorld(scope, world.id) };
}
