import {
  ChatInputCommandInteraction,
  AutocompleteInteraction,
  EmbedBuilder,
  Colors,
  MessageFlags,
} from "discord.js";
import { Command } from "../types";
import {
  validatePushConfig,
  executePushRequestAction,
  executePushSentAction,
  executePushDeleteAction,
  executePushCloseAction,
  executePushEditAction,
} from "../actions";
import { executePushEditContributionAction } from "../actions/push-edit-contribution.action";
import { executePushTransferAction } from "../actions/push-transfer.action";
import { getPushLeaderboard, getPlayerPushStats } from "../services/push-stats";
import { executePushStatsEditAction, executePushStatsTransferAction } from "../actions/push-stats.action";
import { runInScope } from "../actions/queue";
import { getPushRequestByChannelId } from "../services/push-requests";
import { getVillageAt, formatVillageDisplay } from "../services/map-data";
import { getScopeConfig } from "../config/guild-config";
import { withRetry } from "../utils/retry";
import { guildCommand, readWorldOption, respondWorldChoices, withWorldOption } from "./shared";
import { formatResources } from "../utils/format";
import { errors, failReply, failEdit } from "../actions/messages";
import { confirmationEdit, asConfirm, channelUrl } from "../actions/messages";
import { buildActionContext } from "../actions/context";
import { confedSuffix, resolveScope } from "../config/scope";

export const pushCommand: Command = {
  topic: "pushes",
  summary: "Resource pushes: one thread per request, report what you sent inside it",
  data: guildCommand("push", "Resource pushes: ask for resources or report what you sent")
    .addSubcommand((sub) =>
      sub
        .setName("request")
        .setDescription("Open a push thread for a village that needs resources")
        .addStringOption((opt) =>
          opt.setName("coords").setDescription("Village coordinates, for example 123|456").setRequired(true)
        )
        .addIntegerOption((opt) =>
          opt.setName("amount").setDescription("Resources needed in total").setRequired(true).setMinValue(1)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("sent")
        .setDescription("Report resources you sent (use inside the push thread)")
        .addIntegerOption((opt) =>
          opt.setName("amount").setDescription("Resources you sent").setRequired(true).setMinValue(1)
        )
        .addUserOption((opt) =>
          opt.setName("for").setDescription("Credit another member instead of yourself")
        )
    )
    .addSubcommand((sub) =>
      sub.setName("close").setDescription("Close this push and archive the thread (requester or manager)")
    )
    .addSubcommand((sub) =>
      sub.setName("delete").setDescription("Delete this push and its thread for good (manager, no undo)")
    )
    .addSubcommand((sub) =>
      sub
        .setName("edit")
        .setDescription("Change how many resources this push needs (use inside the thread)")
        .addIntegerOption((opt) =>
          opt.setName("amount").setDescription("New total needed").setRequired(true).setMinValue(1)
        )
    )
    .addSubcommandGroup((group) =>
      group
        .setName("stats")
        .setDescription("Push statistics")
        .addSubcommand((sub) =>
          withWorldOption(sub.setName("leaderboard").setDescription("Show players ranked by total resources sent"))
        )
        .addSubcommand((sub) =>
          withWorldOption(
            sub
              .setName("player")
              .setDescription("Show stats for a specific player")
              .addStringOption((opt) =>
                opt
                  .setName("name")
                  .setDescription("In-game player name")
                  .setRequired(true)
                  .setAutocomplete(true)
              )
          )
        )
        .addSubcommand((sub) =>
          sub
            .setName("edit")
            .setDescription("Edit a player's stats in the current world")
            .addStringOption((opt) =>
              opt
                .setName("player")
                .setDescription("Player's in-game name")
                .setRequired(true)
                .setAutocomplete(true)
            )
            .addIntegerOption((opt) =>
              opt
                .setName("amount")
                .setDescription("New total contribution amount")
                .setRequired(true)
                .setMinValue(0)
            )
        )
        .addSubcommand((sub) =>
          sub
            .setName("transfer")
            .setDescription("Transfer all stats from one player to another")
            .addStringOption((opt) =>
              opt
                .setName("from")
                .setDescription("Source player's in-game name")
                .setRequired(true)
                .setAutocomplete(true)
            )
            .addStringOption((opt) =>
              opt
                .setName("to")
                .setDescription("Target player's in-game name")
                .setRequired(true)
            )
        )
    )
    .addSubcommandGroup((group) =>
      group
        .setName("contributor")
        .setDescription("Manage contributors")
        .addSubcommand((sub) =>
          sub
            .setName("edit")
            .setDescription("Edit a contributor's amount (use in push channel)")
            .addStringOption((opt) =>
              opt
                .setName("player")
                .setDescription("Contributor's in-game name")
                .setRequired(true)
                .setAutocomplete(true)
            )
            .addIntegerOption((opt) =>
              opt
                .setName("amount")
                .setDescription("New contribution amount")
                .setRequired(true)
                .setMinValue(0)
            )
        )
        .addSubcommand((sub) =>
          sub
            .setName("transfer")
            .setDescription("Transfer contribution to another player (use in push channel)")
            .addStringOption((opt) =>
              opt
                .setName("from")
                .setDescription("Source contributor's in-game name")
                .setRequired(true)
                .setAutocomplete(true)
            )
            .addStringOption((opt) =>
              opt
                .setName("to")
                .setDescription("Target player's in-game name")
                .setRequired(true)
            )
        )
    ),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const subcommandGroup = interaction.options.getSubcommandGroup(false);
    const subcommand = interaction.options.getSubcommand();

    // Handle stats subcommand group
    if (subcommandGroup === "stats") {
      if (subcommand === "leaderboard") {
        await handleStatsLeaderboard(interaction);
      } else if (subcommand === "player") {
        await handleStatsPlayer(interaction);
      } else if (subcommand === "edit") {
        await handleStatsEdit(interaction);
      } else if (subcommand === "transfer") {
        await handleStatsTransfer(interaction);
      }
      return;
    }

    // Handle contributor subcommand group
    if (subcommandGroup === "contributor") {
      if (subcommand === "edit") {
        await handleContributorEdit(interaction);
      } else if (subcommand === "transfer") {
        await handleContributorTransfer(interaction);
      }
      return;
    }

    // Handle main subcommands
    switch (subcommand) {
      case "request":
        await handleRequest(interaction);
        break;
      case "sent":
        await handleSent(interaction);
        break;
      case "close":
        await handleClose(interaction);
        break;
      case "delete":
        await handleDelete(interaction);
        break;
      case "edit":
        await handleEdit(interaction);
        break;
    }
  },

  async autocomplete(interaction: AutocompleteInteraction): Promise<void> {
    const focusedOption = interaction.options.getFocused(true);
    const subcommandGroup = interaction.options.getSubcommandGroup(false);
    if (focusedOption.name === "world") {
      await respondWorldChoices(interaction);
      return;
    }

    // Stats group uses global leaderboard for autocomplete
    if (subcommandGroup === "stats" && (focusedOption.name === "name" || focusedOption.name === "player" || focusedOption.name === "from")) {
      const scope = await resolveScope(interaction);
      if (!scope) {
        await interaction.respond([]);
        return;
      }

      const leaderboard = getPushLeaderboard(scope);
      const searchValue = focusedOption.value.toLowerCase();

      // Filter and limit to 25 results (Discord's max)
      const filtered = leaderboard
        .filter((entry) => entry.accountName.toLowerCase().includes(searchValue))
        .slice(0, 25)
        .map((entry) => ({
          name: `${entry.accountName} (${formatResources(entry.totalResources)})`,
          value: entry.accountName,
        }));

      await interaction.respond(filtered);
    } else if (subcommandGroup === "contributor" && (focusedOption.name === "player" || focusedOption.name === "from")) {
      // Contributor group uses current push channel contributors
      const scope = await resolveScope(interaction);
      if (!scope) {
        await interaction.respond([]);
        return;
      }

      const channelId = interaction.channelId;
      const requestData = getPushRequestByChannelId(scope, channelId);
      if (!requestData) {
        await interaction.respond([]);
        return;
      }

      const searchValue = focusedOption.value.toLowerCase();
      const contributors = requestData.request.contributors;

      // Sort by resources (highest first) and filter
      const filtered = [...contributors]
        .sort((a, b) => b.resources - a.resources)
        .filter((c) => c.accountName.toLowerCase().includes(searchValue))
        .slice(0, 25)
        .map((c) => ({
          name: `${c.accountName} (${formatResources(c.resources)})`,
          value: c.accountName,
        }));

      await interaction.respond(filtered);
    }
  },
};

async function handleRequest(interaction: ChatInputCommandInteraction): Promise<void> {
  // 1. Validate configuration
  const validation = validatePushConfig(await resolveScope(interaction));
  if (!validation.valid) {
    await interaction.reply(failReply(validation.error, interaction));
    return;
  }

  // 2. Parse inputs
  const coordsInput = interaction.options.getString("coords", true);
  const resourcesNeeded = interaction.options.getInteger("amount", true);

  // 3. Defer reply
  await withRetry(() => interaction.deferReply({ flags: MessageFlags.Ephemeral }));

  // 4. Execute action
  const result = await runInScope(validation.scope, () => executePushRequestAction(
    buildActionContext(interaction, validation.scope, validation.config),
    {
      coords: coordsInput,
      resourcesNeeded,
    }
  ));

  // 5. Handle response
  if (!result.success) {
    await interaction.editReply(failEdit(result.error, interaction));
    return;
  }

  await interaction.editReply(
    confirmationEdit(result.confirmText ?? asConfirm(result.actionText), {
      actionId: result.actionId,
      panelUrl: result.channelId ? channelUrl(validation.guildId, result.channelId) : undefined,
      panelLabel: "Open thread",
    })
  );
}

async function handleSent(interaction: ChatInputCommandInteraction): Promise<void> {
  // 1. Validate configuration
  const validation = validatePushConfig(await resolveScope(interaction));
  if (!validation.valid) {
    await interaction.reply(failReply(validation.error, interaction));
    return;
  }

  // 2. Get request from channel context
  const channelId = interaction.channelId;
  const requestData = getPushRequestByChannelId(validation.scope, channelId);
  if (!requestData) {
    await interaction.reply({
      content: errors.notInThread("push"),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // 3. Parse inputs
  const resources = interaction.options.getInteger("amount", true);
  const creditUser = interaction.options.getUser("for");

  // 4. Defer reply
  await withRetry(() => interaction.deferReply({ flags: MessageFlags.Ephemeral }));

  // 5. Execute action
  const result = await runInScope(validation.scope, () => executePushSentAction(
    buildActionContext(interaction, validation.scope, validation.config),
    {
      target: requestData.requestId.toString(),
      resources,
      creditUserId: creditUser?.id,
    }
  ));

  // 6. Handle response
  if (!result.success) {
    await interaction.editReply(failEdit(result.error, interaction));
    return;
  }

  await interaction.editReply(
    confirmationEdit(result.confirmText ?? asConfirm(result.actionText), { actionId: result.actionId })
  );
}

/** Close = the requester or a manager archives the thread; the data stays. */
async function handleClose(interaction: ChatInputCommandInteraction): Promise<void> {
  const validation = validatePushConfig(await resolveScope(interaction));
  if (!validation.valid) {
    await interaction.reply(failReply(validation.error, interaction));
    return;
  }
  const requestData = getPushRequestByChannelId(validation.scope, interaction.channelId);
  if (!requestData) {
    await interaction.reply({ content: errors.notInThread("push"), flags: MessageFlags.Ephemeral });
    return;
  }

  await withRetry(() => interaction.deferReply({ flags: MessageFlags.Ephemeral }));
  const result = await runInScope(validation.scope, () => executePushCloseAction(
    buildActionContext(interaction, validation.scope, validation.config),
    { requestId: requestData.requestId },
    {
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
}

async function handleDelete(interaction: ChatInputCommandInteraction): Promise<void> {
  // 1. Validate configuration
  const validation = validatePushConfig(await resolveScope(interaction));
  if (!validation.valid) {
    await interaction.reply(failReply(validation.error, interaction));
    return;
  }

  // 2. Get request from channel context
  const channelId = interaction.channelId;
  const requestData = getPushRequestByChannelId(validation.scope, channelId);
  if (!requestData) {
    await interaction.reply({
      content: errors.notInThread("push"),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // 3. Defer reply
  await withRetry(() => interaction.deferReply({ flags: MessageFlags.Ephemeral }));

  // 4. Execute action
  const result = await runInScope(validation.scope, () => executePushDeleteAction(
    buildActionContext(interaction, validation.scope, validation.config),
    {
      requestId: requestData.requestId,
    }
  ));

  // 5. Handle response
  if (!result.success) {
    await interaction.editReply(failEdit(result.error, interaction));
    return;
  }

  try {
    await interaction.editReply(confirmationEdit(result.confirmText ?? asConfirm(result.actionText)));
  } catch {
    // the thread was deleted; the reply may already be gone
  }
}

async function handleEdit(interaction: ChatInputCommandInteraction): Promise<void> {
  // 1. Validate configuration
  const validation = validatePushConfig(await resolveScope(interaction));
  if (!validation.valid) {
    await interaction.reply(failReply(validation.error, interaction));
    return;
  }

  // 2. Get request from channel context
  const channelId = interaction.channelId;
  const requestData = getPushRequestByChannelId(validation.scope, channelId);
  if (!requestData) {
    await interaction.reply({
      content: errors.notInThread("push"),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // 3. Parse inputs
  const resourcesNeeded = interaction.options.getInteger("amount", true);

  // 4. Defer reply
  await withRetry(() => interaction.deferReply({ flags: MessageFlags.Ephemeral }));

  // 5. Execute action
  const result = await runInScope(validation.scope, () => executePushEditAction(
    buildActionContext(interaction, validation.scope, validation.config),
    {
      requestId: requestData.requestId,
      resourcesNeeded,
    }
  ));

  // 6. Handle response
  if (!result.success) {
    await interaction.editReply(failEdit(result.error, interaction));
    return;
  }

  await interaction.editReply(
    confirmationEdit(result.confirmText ?? asConfirm(result.actionText), { actionId: result.actionId })
  );
}

async function handleContributorEdit(interaction: ChatInputCommandInteraction): Promise<void> {
  // 1. Validate configuration
  const validation = validatePushConfig(await resolveScope(interaction));
  if (!validation.valid) {
    await interaction.reply(failReply(validation.error, interaction));
    return;
  }

  // 2. Get request from channel context
  const channelId = interaction.channelId;
  const requestData = getPushRequestByChannelId(validation.scope, channelId);
  if (!requestData) {
    await interaction.reply({
      content: errors.notInThread("push"),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // 3. Parse inputs
  const playerName = interaction.options.getString("player", true);
  const newAmount = interaction.options.getInteger("amount", true);

  // 4. Defer reply
  await withRetry(() => interaction.deferReply({ flags: MessageFlags.Ephemeral }));

  // 5. Execute action
  const result = await runInScope(validation.scope, () => executePushEditContributionAction(
    buildActionContext(interaction, validation.scope, validation.config),
    {
      requestId: requestData.requestId,
      accountName: playerName,
      newAmount,
    }
  ));

  // 6. Handle response
  if (!result.success) {
    await interaction.editReply(failEdit(result.error, interaction));
    return;
  }

  await interaction.editReply(
    confirmationEdit(result.confirmText ?? asConfirm(result.actionText), { actionId: result.actionId })
  );
}

async function handleContributorTransfer(interaction: ChatInputCommandInteraction): Promise<void> {
  // 1. Validate configuration
  const validation = validatePushConfig(await resolveScope(interaction));
  if (!validation.valid) {
    await interaction.reply(failReply(validation.error, interaction));
    return;
  }

  // 2. Get request from channel context
  const channelId = interaction.channelId;
  const requestData = getPushRequestByChannelId(validation.scope, channelId);
  if (!requestData) {
    await interaction.reply({
      content: errors.notInThread("push"),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // 3. Parse inputs
  const fromAccount = interaction.options.getString("from", true);
  const toAccount = interaction.options.getString("to", true);

  // 4. Defer reply
  await withRetry(() => interaction.deferReply({ flags: MessageFlags.Ephemeral }));

  // 5. Execute action
  const result = await runInScope(validation.scope, () => executePushTransferAction(
    buildActionContext(interaction, validation.scope, validation.config),
    {
      requestId: requestData.requestId,
      fromAccount,
      toAccount,
    }
  ));

  // 6. Handle response
  if (!result.success) {
    await interaction.editReply(failEdit(result.error, interaction));
    return;
  }

  await interaction.editReply(
    confirmationEdit(result.confirmText ?? asConfirm(result.actionText), { actionId: result.actionId })
  );
}

async function handleStatsLeaderboard(interaction: ChatInputCommandInteraction): Promise<void> {
  const scope = await resolveScope(interaction);
  if (!scope) {
    await interaction.reply({ content: errors.guildOnly(), flags: MessageFlags.Ephemeral });
    return;
  }

  const world = await readWorldOption(interaction, scope);
  if (!world) return;

  await withRetry(() => interaction.deferReply());

  const leaderboard = getPushLeaderboard(scope, world.id);

  if (leaderboard.length === 0) {
    await interaction.editReply({ content: `No push stats in ${world.label}.` });
    return;
  }

  const embed = new EmbedBuilder()
    .setTitle(`Push Leaderboard${confedSuffix(scope)}`)
    .setColor(Colors.Gold)
    .setFooter({ text: world.label })
    .setTimestamp();

  const lines: string[] = [];
  for (let i = 0; i < Math.min(leaderboard.length, 15); i++) {
    const entry = leaderboard[i];
    const medal = i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : `**${i + 1}.**`;
    lines.push(
      `${medal} **${entry.accountName}** - ${formatResources(entry.totalResources)} (${entry.villageCount} villages)`
    );
  }

  embed.setDescription(lines.join("\n"));

  await interaction.editReply({ embeds: [embed] });
}

async function handleStatsPlayer(interaction: ChatInputCommandInteraction): Promise<void> {
  const scope = await resolveScope(interaction);
  if (!scope) {
    await interaction.reply({ content: errors.guildOnly(), flags: MessageFlags.Ephemeral });
    return;
  }

  const playerName = interaction.options.getString("name", true);
  const world = await readWorldOption(interaction, scope);
  if (!world) return;

  await withRetry(() => interaction.deferReply());

  const stats = getPlayerPushStats(scope, playerName, world.id);

  if (!stats) {
    await interaction.editReply({ content: `No push stats for player **${playerName}** in ${world.label}.` });
    return;
  }

  const serverKey = world.mapKey;

  const embed = new EmbedBuilder()
    .setTitle(`Push stats: ${stats.accountName}`)
    .setColor(Colors.Gold)
    .setFooter({ text: world.label })
    .setTimestamp();

  const lines: string[] = [];
  lines.push(`**Total sent:** ${formatResources(stats.totalResources)}`);
  lines.push("");
  lines.push("**Villages:**");

  for (const village of stats.villages.slice(0, 10)) {
    let villageLine = `(${village.x}|${village.y})`;
    if (serverKey) {
      const villageInfo = await getVillageAt(serverKey, village.x, village.y);
      if (villageInfo) {
        villageLine = formatVillageDisplay(serverKey, villageInfo);
      }
    }
    lines.push(`• ${villageLine} - ${formatResources(village.resources)}`);
  }

  if (stats.villages.length > 10) {
    lines.push(`... and ${stats.villages.length - 10} villages`);
  }

  embed.setDescription(lines.join("\n"));

  await interaction.editReply({ embeds: [embed] });
}

async function handleStatsEdit(interaction: ChatInputCommandInteraction): Promise<void> {
  const scope = await resolveScope(interaction);
  if (!scope) {
    await interaction.reply({ content: errors.guildOnly(), flags: MessageFlags.Ephemeral });
    return;
  }

  const playerName = interaction.options.getString("player", true);
  const newAmount = interaction.options.getInteger("amount", true);

  await withRetry(() => interaction.deferReply({ flags: MessageFlags.Ephemeral }));

  const context = buildActionContext(interaction, scope, getScopeConfig(scope));
  const result = await runInScope(scope, () => executePushStatsEditAction(context, { playerName, amount: newAmount }));

  if (!result.success) {
    await interaction.editReply(failEdit(result.error, interaction));
    return;
  }

  await interaction.editReply({ content: result.confirmText });
}

async function handleStatsTransfer(interaction: ChatInputCommandInteraction): Promise<void> {
  const scope = await resolveScope(interaction);
  if (!scope) {
    await interaction.reply({ content: errors.guildOnly(), flags: MessageFlags.Ephemeral });
    return;
  }

  const fromAccount = interaction.options.getString("from", true);
  const toAccount = interaction.options.getString("to", true);

  await withRetry(() => interaction.deferReply({ flags: MessageFlags.Ephemeral }));

  const context = buildActionContext(interaction, scope, getScopeConfig(scope));
  const result = await runInScope(scope, () => executePushStatsTransferAction(context, { from: fromAccount, to: toAccount }));

  if (!result.success) {
    await interaction.editReply(failEdit(result.error, interaction));
    return;
  }

  await interaction.editReply({ content: result.confirmText });
}

