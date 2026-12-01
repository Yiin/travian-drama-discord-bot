import {
  ChatInputCommandInteraction,
  AutocompleteInteraction,
  User,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags,
} from "discord.js";
import { Command } from "../types";
import { getGuildConfig, getScopeConfig } from "../config/guild-config";
import { confedSuffix, Scope } from "../config/scope";
import { requireAdmin } from "../utils/permissions";
import {
  getLeaderboard,
  getUserStats,
  getVillageStats,
  getAllVillageStats,
  getLastResetTime,
} from "../services/stats";
import { getVillageAt, getPlayerByExactName, searchPlayersByName, villageLink } from "../services/map-data";
import { getAllPlayers } from "../services/player-accounts";
import { guildCommand, readWorldOption, requireScope, respondWorldChoices, withWorldOption } from "./shared";
import { parseCoords } from "../utils/parse-coords";
import { formatNumber } from "../utils/format";
import { errors, cmd, failReply, confirmation, asConfirm } from "../actions/messages";
import { executeStatsAdjustAction } from "../actions/stats-adjust.action";
import { executeStatsResetAction } from "../actions/stats-reset.action";
import { runInScope } from "../actions/queue";
import { buildActionContext } from "../actions/context";
import { currentWorld, worldLabel } from "../services/worlds";

export const statsCommand: Command = {
  topic: "info",
  summary: "Defense statistics: leaderboard, per user, per player, per village",
  data: guildCommand("stats", "Defense statistics")
    .addSubcommand((sub) => withWorldOption(sub.setName("leaderboard").setDescription("Members ranked by troops sent")))
    .addSubcommand((sub) => withWorldOption(sub.setName("me").setDescription("Your own troops sent, per village")))
    .addSubcommand((sub) =>
      withWorldOption(
        sub
          .setName("user")
          .setDescription("Troops sent by one member")
          .addUserOption((opt) => opt.setName("user").setDescription("The member").setRequired(true))
      )
    )
    .addSubcommand((sub) =>
      sub
        .setName("player")
        .setDescription("Defense collected by each village of a Travian player, current world")
        .addStringOption((opt) =>
          opt.setName("name").setDescription("Exact Travian player name").setRequired(true).setAutocomplete(true)
        )
    )
    .addSubcommand((sub) =>
      withWorldOption(
        sub
          .setName("village")
          .setDescription("Who sent defense to one village")
          .addStringOption((opt) =>
            opt.setName("coords").setDescription("Village coordinates, for example 123|456").setRequired(true)
          )
      )
    )
    .addSubcommand((sub) => withWorldOption(sub.setName("stacks").setDescription("Villages ranked by defense collected")))
    .addSubcommand((sub) => sub.setName("players").setDescription("Linked accounts with their Discord users and sitters"))
    .addSubcommand((sub) =>
      sub
        .setName("add")
        .setDescription("Add or subtract troops in the stats without a request (admin)")
        .addStringOption((opt) =>
          opt.setName("coords").setDescription("Village coordinates, for example 123|456").setRequired(true)
        )
        .addIntegerOption((opt) =>
          opt.setName("troops").setDescription("Troops to add; negative subtracts").setRequired(true)
        )
        .addUserOption((opt) => opt.setName("for").setDescription("Credit this member instead of yourself"))
    )
    .addSubcommand((sub) => sub.setName("reset").setDescription("Reset the current world's defense stats here; inside a confed category, that confed's (admin)")),

  async autocomplete(interaction: AutocompleteInteraction): Promise<void> {
    if (interaction.options.getFocused(true).name === "world") {
      await respondWorldChoices(interaction);
      return;
    }
    const guildId = interaction.guildId;
    const typed = interaction.options.getFocused().trim();
    const config = guildId ? getGuildConfig(guildId) : {};
    if (!config.serverKey || typed.length < 2) {
      await interaction.respond([]);
      return;
    }
    const players = await searchPlayersByName(config.serverKey, typed, 25);
    await interaction.respond(
      players.map((p) => ({
        name: `${p.playerName} · ${p.villageCount} villages`.slice(0, 100),
        value: p.playerName.slice(0, 100),
      }))
    );
  },

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const scope = await requireScope(interaction);
    if (!scope) return;

    switch (interaction.options.getSubcommand()) {
      case "leaderboard":
        await handleLeaderboard(interaction, scope);
        break;
      case "me":
        await handleUser(interaction, scope, interaction.user);
        break;
      case "user":
        await handleUser(interaction, scope, interaction.options.getUser("user", true));
        break;
      case "player":
        await handlePlayer(interaction, scope);
        break;
      case "village":
        await handleVillage(interaction, scope);
        break;
      case "stacks":
        await handleStacks(interaction, scope);
        break;
      case "players":
        await handlePlayers(interaction, scope);
        break;
      case "add":
        await handleAdd(interaction, scope);
        break;
      case "reset":
        if (!(await requireAdmin(interaction))) return;
        await handleReset(interaction, scope);
        break;
    }
  },
};

async function handleLeaderboard(
  interaction: ChatInputCommandInteraction,
  scope: Scope
): Promise<void> {
  const world = await readWorldOption(interaction, scope);
  if (!world) return;
  const leaderboard = getLeaderboard(scope, world.id);

  if (leaderboard.length === 0) {
    await interaction.reply({
      content: `⚠️ **No stats recorded yet** in ${world.label}.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const lastReset = getLastResetTime(scope, world.id);
  const resetDate = new Date(lastReset).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  const lines: string[] = [];
  const top15 = leaderboard.slice(0, 15);

  for (let i = 0; i < top15.length; i++) {
    const entry = top15[i];
    const medal = i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : `${i + 1}.`;
    lines.push(
      `${medal} <@${entry.userId}> │ **${formatNumber(entry.totalTroops)}** troops (${entry.villageCount} villages)`
    );
  }

  const embed = new EmbedBuilder()
    .setTitle(`Defense Leaderboard${confedSuffix(scope)}`)
    .setDescription(lines.join("\n"))
    .setFooter({ text: `${world.label} • Stats since ${resetDate}` })
    .setColor(0x5865f2);

  await interaction.reply({ embeds: [embed] });
}

async function handleUser(
  interaction: ChatInputCommandInteraction,
  scope: Scope,
  user: User
): Promise<void> {
  const world = await readWorldOption(interaction, scope);
  if (!world) return;
  const serverKey = world.mapKey;

  const userStats = getUserStats(scope, user.id, world.id);

  if (!userStats) {
    await interaction.reply({
      content: user.id === interaction.user.id ? `⚠️ **No troops recorded for you yet** in ${world.label}.` : `⚠️ **No troops recorded for <@${user.id}> yet** in ${world.label}.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply();

  const lines: string[] = [];

  for (const v of userStats.villages.slice(0, 15)) {
    let villageName = `(${v.x}|${v.y})`;

    if (serverKey) {
      const village = await getVillageAt(serverKey, v.x, v.y);
      if (village) {
        villageName = villageLink(serverKey, v, village.villageName);
      }
    }

    lines.push(`${villageName} │ **${formatNumber(v.troops)}**`);
  }

  if (userStats.villages.length > 15) {
    lines.push(`*...and ${userStats.villages.length - 15} more villages*`);
  }

  const embed = new EmbedBuilder()
    .setTitle(`Stats for ${user.displayName}`)
    .setDescription(
      `**Total:** ${formatNumber(userStats.totalTroops)} troops across ${userStats.villages.length} villages\n\n${lines.join("\n")}`
    )
    .setFooter({ text: world.label })
    .setColor(0x5865f2)
    .setThumbnail(user.displayAvatarURL());

  await interaction.editReply({ embeds: [embed] });
}

async function handlePlayer(
  interaction: ChatInputCommandInteraction,
  scope: Scope
): Promise<void> {
  const playerName = interaction.options.getString("name", true);
  const config = getScopeConfig(scope);
  const serverKey = config.serverKey;

  if (!serverKey) {
    await interaction.reply({
      ...failReply(errors.notSetUp(), interaction),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply();

  const playerData = await getPlayerByExactName(serverKey, playerName);

  if (!playerData) {
    await interaction.editReply({
      content: `Player "${playerName}" not found.`,
    });
    return;
  }

  const { player, villages } = playerData;
  const lines: string[] = [];
  let totalCollected = 0;

  for (const v of villages) {
    const villageStats = getVillageStats(scope, v.x, v.y);
    const collected = villageStats?.totalTroops || 0;
    totalCollected += collected;

    const collectedStr = collected > 0 ? `**${formatNumber(collected)}**` : "0";
    lines.push(`${villageLink(serverKey, v, v.villageName)} │ ${collectedStr}`);
  }

  const allianceStr = player.allianceName ? ` [${player.allianceName}]` : "";

  const embed = new EmbedBuilder()
    .setTitle(`Villages of ${player.playerName}${allianceStr}`)
    .setDescription(
      `**Total collected:** ${formatNumber(totalCollected)} troops\n\n${lines.join("\n")}`
    )
    .setFooter({ text: `${villages.length} villages • ${formatNumber(player.totalPopulation)} population` })
    .setColor(0x5865f2);

  await interaction.editReply({ embeds: [embed] });
}

async function handleVillage(
  interaction: ChatInputCommandInteraction,
  scope: Scope
): Promise<void> {
  const world = await readWorldOption(interaction, scope);
  if (!world) return;
  const coordsInput = interaction.options.getString("coords", true);
  const coords = parseCoords(coordsInput);

  if (!coords) {
    await interaction.reply({
      content: errors.invalidCoords(),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const serverKey = world.mapKey;

  const villageStats = getVillageStats(scope, coords.x, coords.y, world.id);

  if (!villageStats) {
    await interaction.reply({
      content: `No stats recorded for (${coords.x}|${coords.y}) in ${world.label}.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply();

  let villageName = `(${coords.x}|${coords.y})`;
  let playerInfo = "";

  if (serverKey) {
    const village = await getVillageAt(serverKey, coords.x, coords.y);
    if (village) {
      villageName = village.villageName;
      playerInfo = ` (${village.playerName})`;
    }
  }

  const lines: string[] = [];

  for (const c of villageStats.contributors.slice(0, 15)) {
    lines.push(`<@${c.userId}> │ **${formatNumber(c.troops)}**`);
  }

  if (villageStats.contributors.length > 15) {
    lines.push(`*...and ${villageStats.contributors.length - 15} more contributors*`);
  }

  const embed = new EmbedBuilder()
    .setTitle(`Defense at ${villageName}${playerInfo}`)
    .setDescription(
      `**Total:** ${formatNumber(villageStats.totalTroops)} troops from ${villageStats.contributors.length} defenders\n\n${lines.join("\n")}`
    )
    .setFooter({ text: world.label })
    .setColor(0x5865f2);

  await interaction.editReply({ embeds: [embed] });
}

async function handleStacks(
  interaction: ChatInputCommandInteraction,
  scope: Scope
): Promise<void> {
  const world = await readWorldOption(interaction, scope);
  if (!world) return;
  const allVillages = getAllVillageStats(scope, world.id);

  if (allVillages.length === 0) {
    await interaction.reply({
      content: `No stats recorded yet in ${world.label}.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const serverKey = world.mapKey;

  await interaction.deferReply();

  const lines: string[] = [];
  const top15 = allVillages.slice(0, 15);

  for (let i = 0; i < top15.length; i++) {
    const v = top15[i];
    let villageName = `(${v.x}|${v.y})`;

    if (serverKey) {
      const village = await getVillageAt(serverKey, v.x, v.y);
      if (village) {
        villageName = villageLink(serverKey, v, village.villageName);
      }
    }

    const rank = i + 1;
    lines.push(
      `${rank}. ${villageName} │ **${formatNumber(v.totalTroops)}** (${v.contributorCount} senders)`
    );
  }

  if (allVillages.length > 15) {
    lines.push(`\n*...and ${allVillages.length - 15} more villages*`);
  }

  const totalTroops = allVillages.reduce((sum, v) => sum + v.totalTroops, 0);

  const embed = new EmbedBuilder()
    .setTitle("Most Defended Villages")
    .setDescription(lines.join("\n"))
    .setFooter({ text: `${world.label} • ${allVillages.length} villages • ${formatNumber(totalTroops)} total troops` })
    .setColor(0x5865f2);

  await interaction.editReply({ embeds: [embed] });
}

export const STATS_RESET_CONFIRM_ID = "stats_reset_confirm";
export const STATS_RESET_CANCEL_ID = "stats_reset_cancel";

/** Confirmation messages with a live collector; the global dispatcher answers the rest. */
const activeResets = new Set<string>();
export function isStatsResetActive(messageId: string): boolean {
  return activeResets.has(messageId);
}

async function handleReset(
  interaction: ChatInputCommandInteraction,
  scope: Scope
): Promise<void> {
  const confirmButton = new ButtonBuilder()
    .setCustomId(STATS_RESET_CONFIRM_ID)
    .setLabel("Yes, reset these stats")
    .setStyle(ButtonStyle.Danger);

  const cancelButton = new ButtonBuilder()
    .setCustomId(STATS_RESET_CANCEL_ID)
    .setLabel("Cancel")
    .setStyle(ButtonStyle.Secondary);

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    confirmButton,
    cancelButton
  );

  const response = await interaction.reply({
    content: `Reset the defense stats${confedSuffix(scope)} for ${worldLabel(currentWorld(scope))}? Past worlds stay. This cannot be undone.`,
    components: [row],
    flags: MessageFlags.Ephemeral,
    withResponse: true,
  });
  const message = response.resource?.message;
  if (!message) return;
  activeResets.add(message.id);

  try {
    const buttonInteraction = await message.awaitMessageComponent({
      componentType: ComponentType.Button,
      time: 30000,
    });

    if (buttonInteraction.customId === STATS_RESET_CONFIRM_ID) {
      const context = buildActionContext(buttonInteraction, scope, getScopeConfig(scope));
      const result = await runInScope(scope, () => executeStatsResetAction(context));
      await buttonInteraction.update({
        content: result.success ? result.confirmText : result.error,
        components: [],
      });
    } else {
      await buttonInteraction.update({
        content: "Reset cancelled.",
        components: [],
      });
    }
  } catch {
    // Timeout - remove buttons
    await interaction.editReply({
      content: "Reset timed out.",
      components: [],
    });
  } finally {
    activeResets.delete(message.id);
  }
}

async function handlePlayers(interaction: ChatInputCommandInteraction, scope: Scope): Promise<void> {
  const players = getAllPlayers(scope.guildId);

  if (players.length === 0) {
    await interaction.reply({
      content: `⚠️ **No linked accounts yet.** Link yours with ${cmd("account link")}.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const lines = players.map((player) => {
    const owners = player.owners.length > 0 ? player.owners.map((id) => `<@${id}>`).join(", ") : "_no owner_";
    const sitters = player.sitters.length > 0 ? ` (sitters: ${player.sitters.map((id) => `<@${id}>`).join(", ")})` : "";
    return `**${player.name}**: ${owners}${sitters}`;
  });

  // Discord caps messages at 2000 characters; chunk without pinging anyone
  const chunks: string[] = [];
  let current = "";
  for (const line of lines) {
    if (current.length + line.length + 1 > 1900) {
      chunks.push(current);
      current = line;
    } else {
      current += (current ? "\n" : "") + line;
    }
  }
  if (current) chunks.push(current);

  await interaction.reply({ content: chunks[0], allowedMentions: { parse: [] } });
  for (const chunk of chunks.slice(1)) {
    await interaction.followUp({ content: chunk, allowedMentions: { parse: [] } });
  }
}

async function handleAdd(interaction: ChatInputCommandInteraction, scope: Scope): Promise<void> {
  const target = interaction.options.getUser("for") ?? interaction.user;
  const context = buildActionContext(interaction, scope, getScopeConfig(scope));
  const result = await runInScope(scope, () =>
    executeStatsAdjustAction(context, {
      coords: interaction.options.getString("coords", true),
      troops: interaction.options.getInteger("troops", true),
      forUserId: target.id,
    })
  );
  if (!result.success) {
    await interaction.reply(failReply(result.error, interaction));
    return;
  }
  await interaction.reply({
    ...confirmation(result.confirmText ?? asConfirm(result.actionText), { actionId: result.actionId }),
    allowedMentions: { parse: [] },
  });
}
