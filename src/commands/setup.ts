import {
  ChatInputCommandInteraction,
  AutocompleteInteraction,
  ChannelType,
  MessageFlags,
} from "discord.js";
import { Command } from "../types";
import { getGuildConfig, getAllConfiguredServers, getScopeConfig } from "../config/guild-config";
import { mainScope, resolveScope, Scope, scopeOfChannel } from "../config/scope";
import { withRetry } from "../utils/retry";
import { normalizeServerKey, isValidServerKey } from "../utils/server-key";
import { filterChoices } from "../utils/choices";
import { ChannelKind } from "../actions/messages";
import {
  executeConfedAddAction,
  executeConfedRemoveAction,
  executeSetupChannelAction,
  executeSetupScoutRoleAction,
  executeSetupServerAction,
  executeSetupTimezoneAction,
} from "../actions/setup.action";
import { buildActionContext } from "../actions/context";
import { COMMAND_DEFAULT_PERMISSIONS } from "../actions/permissions";
import { runInScope } from "../actions/queue";
import { buildSetupSummary, setupPanelPayload } from "../services/setup-panel";
import { guildCommand, requireGuild } from "./shared";
import { requireAdmin } from "../utils/permissions";

export { buildSetupSummary };

const CHANNEL_CHOICES: { name: string; value: ChannelKind }[] = [
  { name: "Stack requests", value: "defense" },
  { name: "Defense calls", value: "defcalls" },
  { name: "Scouting", value: "scout" },
  { name: "Resource pushes", value: "push" },
];

export const setupCommand: Command = {
  topic: "admin",
  summary: "Pick the Travian server, channels, scout role and timezone",
  data: guildCommand("setup", "Set up the bot: server, channels, scout role, timezone (admin)")
    .setDefaultMemberPermissions(COMMAND_DEFAULT_PERMISSIONS.setup)
    .addSubcommand((sub) =>
      sub
        .setName("server")
        .setDescription("Pick the Travian game world the bot reads map data from")
        .addStringOption((opt) =>
          opt
            .setName("value")
            .setDescription("Server key or URL, for example ts31.x3.europe or finals")
            .setRequired(true)
            .setAutocomplete(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("channel")
        .setDescription("Pick the channel for one feature")
        .addStringOption((opt) =>
          opt
            .setName("type")
            .setDescription("Which feature")
            .setRequired(true)
            .addChoices(...CHANNEL_CHOICES)
        )
        .addChannelOption((opt) =>
          opt
            .setName("value")
            .setDescription("The channel")
            .setRequired(true)
            .addChannelTypes(ChannelType.GuildText)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("timezone")
        .setDescription("Timezone that typed landing times are in (the Travian server's timezone)")
        .addStringOption((opt) =>
          opt
            .setName("value")
            .setDescription("IANA name, for example Europe/Vilnius. Type clear to use UTC.")
            .setRequired(true)
            .setAutocomplete(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("scoutrole")
        .setDescription("Role to mention on scout requests; leave empty to clear it")
        .addRoleOption((opt) => opt.setName("role").setDescription("The role to mention"))
    )
    .addSubcommand((sub) => sub.setName("show").setDescription("Show the current setup"))
    .addSubcommand((sub) =>
      sub.setName("panel").setDescription("Open the setup panel; inside a confed's category, that confed's panel")
    )
    .addSubcommandGroup((group) =>
      group
        .setName("confed")
        .setDescription("Give each confed in this server its own channels")
        .addSubcommand((sub) =>
          sub
            .setName("add")
            .setDescription("Add a confed: commands in its category use its own channels")
            .addStringOption((opt) =>
              opt.setName("name").setDescription("Confed name, for example BBCTM").setRequired(true).setMaxLength(40)
            )
            .addChannelOption((opt) =>
              opt
                .setName("category")
                .setDescription("The category that holds this confed's channels")
                .setRequired(true)
                .addChannelTypes(ChannelType.GuildCategory)
            )
        )
        .addSubcommand((sub) =>
          sub
            .setName("remove")
            .setDescription("Remove a confed; its category goes back to the main confed")
            .addStringOption((opt) =>
              opt.setName("name").setDescription("The confed").setRequired(true).setAutocomplete(true)
            )
        )
    ),

  async autocomplete(interaction: AutocompleteInteraction): Promise<void> {
    const focused = interaction.options.getFocused(true);
    const typed = String(focused.value);
    const sub = interaction.options.getSubcommand(false);

    if (sub === "timezone") {
      const zones = Intl.supportedValuesOf("timeZone").map((z) => ({ name: z, value: z }));
      const choices = filterChoices([{ name: "clear (use UTC)", value: "clear" }, ...zones], typed);
      await interaction.respond(choices);
      return;
    }

    if (sub === "remove" && interaction.guildId) {
      const confeds = getGuildConfig(interaction.guildId).confeds ?? [];
      await interaction.respond(filterChoices(confeds.map((c) => ({ name: c.name, value: c.id })), typed));
      return;
    }

    if (sub === "server") {
      const current = interaction.guildId ? getGuildConfig(interaction.guildId).serverKey : undefined;
      const known = new Set<string>();
      if (current) known.add(current);
      for (const s of getAllConfiguredServers()) known.add(s.serverKey);
      const normalized = normalizeServerKey(typed);
      if (normalized && isValidServerKey(normalized)) known.add(normalized);
      const choices = [...known].map((key) => ({
        name: key === current ? `${key} (current)` : key,
        value: key,
      }));
      await interaction.respond(filterChoices(choices, typed));
      return;
    }

    await interaction.respond([]);
  },

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const guildId = await requireGuild(interaction);
    if (!guildId) return;
    if (interaction.options.getSubcommandGroup(false) === "confed") {
      if (interaction.options.getSubcommand() === "add") await handleConfedAdd(interaction, guildId);
      else await handleConfedRemove(interaction, guildId);
      return;
    }

    switch (interaction.options.getSubcommand()) {
      case "server":
        await handleServer(interaction, guildId);
        return;
      case "channel":
        await handleChannel(interaction, guildId);
        return;
      case "timezone":
        await handleTimezone(interaction, guildId);
        return;
      case "scoutrole":
        await handleScoutRole(interaction, guildId);
        return;
      case "show":
        // Same gate as the panel; default_member_permissions only hides the command
        if (!(await requireAdmin(interaction))) return;
        await interaction.reply({
          content: buildSetupSummary(guildId),
          flags: MessageFlags.Ephemeral,
          allowedMentions: { parse: [] },
        });
        return;
      case "panel": {
        if (!(await requireAdmin(interaction))) return;
        const scope = (await resolveScope(interaction)) ?? mainScope(guildId);
        await interaction.reply({ ...setupPanelPayload(scope), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
        return;
      }
    }
  },
};

/** Context for a guild-wide setup step: it runs in the main scope. */
function guildContext(interaction: ChatInputCommandInteraction, guildId: string) {
  const scope = mainScope(guildId);
  return { scope, context: buildActionContext(interaction, scope, getGuildConfig(guildId)) };
}

async function handleServer(interaction: ChatInputCommandInteraction, guildId: string): Promise<void> {
  const key = interaction.options.getString("value", true);
  const { scope, context } = guildContext(interaction, guildId);
  // A valid key downloads the map, which can take longer than 3 s; acknowledge first
  const slow = isValidServerKey(normalizeServerKey(key));
  if (slow) await withRetry(() => interaction.deferReply({ flags: MessageFlags.Ephemeral }));
  const result = await runInScope(scope, () => executeSetupServerAction(context, { key }));
  const content = result.success ? result.confirmText : result.error;
  if (slow) await interaction.editReply({ content });
  else await interaction.reply({ content, flags: MessageFlags.Ephemeral });
}

/** The channel's category decides which confed it is for. */
async function handleChannel(interaction: ChatInputCommandInteraction, guildId: string): Promise<void> {
  const kind = interaction.options.getString("type", true) as ChannelKind;
  const channel = interaction.options.getChannel("value", true);
  const scope = await scopeOfChannel(interaction.client, guildId, channel.id);
  const context = buildActionContext(interaction, scope, getScopeConfig(scope));
  const result = await runInScope(scope, () => executeSetupChannelAction(context, { kind, channelId: channel.id }));
  await interaction.reply({ content: result.success ? result.confirmText : result.error, flags: MessageFlags.Ephemeral });
}

async function handleTimezone(interaction: ChatInputCommandInteraction, guildId: string): Promise<void> {
  const value = interaction.options.getString("value", true);
  const { scope, context } = guildContext(interaction, guildId);
  const result = await runInScope(scope, () => executeSetupTimezoneAction(context, { value }));
  await interaction.reply({ content: result.success ? result.confirmText : result.error, flags: MessageFlags.Ephemeral });
}

/** Sets the scout role of the confed whose category this runs in. */
async function handleScoutRole(interaction: ChatInputCommandInteraction, guildId: string): Promise<void> {
  const roleId = interaction.options.getRole("role")?.id ?? null;
  const scope: Scope = (await resolveScope(interaction)) ?? mainScope(guildId);
  const context = buildActionContext(interaction, scope, getScopeConfig(scope));
  const result = await runInScope(scope, () => executeSetupScoutRoleAction(context, { roleId }));
  await interaction.reply({ content: result.success ? result.confirmText : result.error, flags: MessageFlags.Ephemeral });
}

async function handleConfedAdd(interaction: ChatInputCommandInteraction, guildId: string): Promise<void> {
  const name = interaction.options.getString("name", true);
  const category = interaction.options.getChannel("category", true);
  await withRetry(() => interaction.deferReply({ flags: MessageFlags.Ephemeral }));
  const { scope, context } = guildContext(interaction, guildId);
  const result = await runInScope(scope, () => executeConfedAddAction(context, { name, categoryId: category.id }));
  if (!result.success) {
    await interaction.editReply({ content: result.error });
    return;
  }
  await interaction.editReply({ content: result.confirmText });
  await interaction.followUp({
    ...setupPanelPayload({ guildId, confedId: result.confed.id }),
    flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
  });
}

async function handleConfedRemove(interaction: ChatInputCommandInteraction, guildId: string): Promise<void> {
  const confedId = interaction.options.getString("name", true);
  const { scope, context } = guildContext(interaction, guildId);
  const result = await runInScope(scope, () => executeConfedRemoveAction(context, { confedId }));
  await interaction.reply({ content: result.success ? result.confirmText : result.error, flags: MessageFlags.Ephemeral });
}
