import {
  ChatInputCommandInteraction,
  AutocompleteInteraction,
  EmbedBuilder,
  Colors,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  ComponentType,
  MessageFlags,
} from "discord.js";
import { Command } from "../types";
import { parseCoords, parsePlayerUrl } from "../utils/parse-coords";
import { getGuildConfig } from "../config/guild-config";
import {
  getVillageAt,
  getRallyPointLink,
  SendType,
  getTribeName,
  ensureMapData,
  getMapLink,
  searchPlayersByName,
  getVillagesByPlayerName,
  getVillagesByPlayerId,
  getPlayerById,
  PlayerSearchResult,
  VillageData,
} from "../services/map-data";
import { getPlayerHistoryByName, formatPopulationTrend } from "../services/population-history";
import { withRetry } from "../utils/retry";
import { errors, failReply } from "../actions/messages";
import { guildCommand, requireGuild } from "./shared";

// ============================================
// Exported embed builders for reuse
// ============================================

function buildVillageEmbed(
  village: VillageData,
  coords: { x: number; y: number },
  rallyLink: string,
  tribeName: string
): EmbedBuilder {
  return new EmbedBuilder()
    .setTitle(`Village (${coords.x}|${coords.y})`)
    .setColor(Colors.Green)
    .addFields(
      { name: "Village", value: village.villageName || "Unknown", inline: true },
      { name: "Population", value: village.population.toString(), inline: true },
      { name: "Tribe", value: tribeName, inline: true },
      { name: "Player", value: village.playerName || "Unknown", inline: true },
      { name: "Alliance", value: village.allianceName || "None", inline: true },
      { name: "Send troops", value: `[Rally point](${rallyLink})`, inline: false }
    )
    .setTimestamp();
}

function buildPlayerEmbed(
  player: PlayerSearchResult,
  villages: VillageData[],
  serverKey: string
): EmbedBuilder {
  const firstVillage = villages[0];
  const tribeName = getTribeName(firstVillage.tribe);

  // Build villages list (limit to 10 for embed)
  const villageLines: string[] = [];
  const displayVillages = villages.slice(0, 10);
  for (const v of displayVillages) {
    const mapLink = getMapLink(serverKey, { x: v.x, y: v.y });
    villageLines.push(
      `[(${v.x}|${v.y})](${mapLink}) **${v.villageName}** - ${v.population.toLocaleString()} pop`
    );
  }
  if (villages.length > 10) {
    villageLines.push(`... and ${villages.length - 10} more villages`);
  }

  // Get population trend
  const trends = getPlayerHistoryByName(serverKey, player.playerName);
  const trendDisplay = formatPopulationTrend(trends);

  // Build embed
  const embed = new EmbedBuilder()
    .setTitle(`Player: ${player.playerName}`)
    .setColor(Colors.Blue)
    .addFields(
      {
        name: "Total population",
        value: player.totalPopulation.toLocaleString(),
        inline: true,
      },
      { name: "Village count", value: villages.length.toString(), inline: true },
      { name: "Tribe", value: tribeName, inline: true },
      { name: "Alliance", value: player.allianceName || "None", inline: true },
      { name: "Villages", value: villageLines.join("\n"), inline: false }
    );

  // Add trend field if we have history
  if (trends.length > 0) {
    const trendEmoji =
      trendDisplay.changeDirection === "up"
        ? "📈"
        : trendDisplay.changeDirection === "down"
          ? "📉"
          : "➡️";
    const changeText =
      trendDisplay.totalChange !== 0
        ? ` (${trendDisplay.totalChange > 0 ? "+" : ""}${trendDisplay.totalChange.toLocaleString()} per ${trends.length} d.)`
        : "";

    embed.addFields({
      name: `${trendEmoji} Population history${changeText}`,
      value: trendDisplay.lines.join("\n"),
      inline: false,
    });
  }

  embed.setTimestamp();
  return embed;
}

// ============================================
// Slash command
// ============================================

export const LOOKUP_PLAYER_SELECT_ID = "lookup_player_select";
const PLAYER_SELECT_ID = LOOKUP_PLAYER_SELECT_ID;

/** Picker messages with a live collector; the global dispatcher answers the rest. */
const activePickers = new Set<string>();
export function isLookupPickerActive(messageId: string): boolean {
  return activePickers.has(messageId);
}

export const lookupCommand: Command = {
  topic: "info",
  summary: "Look up a village by coordinates or a player by name",
  data: guildCommand("lookup", "Look up a village by coordinates or a player by name")
    .addStringOption((option) =>
      option
        .setName("query")
        .setDescription("Coordinates (123|456), a player name, or a profile URL")
        .setRequired(true)
        .setAutocomplete(true)
    ),

  async autocomplete(interaction: AutocompleteInteraction): Promise<void> {
    const guildId = interaction.guildId;
    const typed = interaction.options.getFocused().trim();
    const config = guildId ? getGuildConfig(guildId) : {};
    if (!config.serverKey || typed.length < 2 || parseCoords(typed) || /^https?:/i.test(typed)) {
      await interaction.respond([]);
      return;
    }
    const players = await searchPlayersByName(config.serverKey, typed, 25);
    await interaction.respond(
      players.map((p) => ({
        name: `${p.playerName} · ${p.villageCount} villages · ${p.totalPopulation.toLocaleString("en-US")} pop`.slice(0, 100),
        value: p.playerName.slice(0, 100),
      }))
    );
  },

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const queryInput = interaction.options.getString("query", true);
    const guildId = await requireGuild(interaction);
    if (!guildId) return;

    const config = getGuildConfig(guildId);

    // Try parsing as player profile URL first
    const playerUrlInfo = parsePlayerUrl(queryInput);
    if (playerUrlInfo) {
      // Player URL includes server key, use it directly
      await handlePlayerIdLookup(interaction, playerUrlInfo.serverKey, playerUrlInfo.playerId);
      return;
    }

    // For other lookups, require guild server config
    if (!config.serverKey) {
      await interaction.reply({
        ...failReply(errors.notSetUp(), interaction),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    // Try parsing as coordinates
    const coords = parseCoords(queryInput);

    if (coords) {
      await handleCoordinateLookup(interaction, config.serverKey, coords);
    } else {
      await handlePlayerLookup(interaction, config.serverKey, queryInput);
    }
  },
};

async function handleCoordinateLookup(
  interaction: ChatInputCommandInteraction,
  serverKey: string,
  coords: { x: number; y: number }
): Promise<void> {
  await withRetry(() => interaction.deferReply());

  const dataReady = await ensureMapData(serverKey);
  if (!dataReady) {
    await interaction.editReply({
      content: errors.mapUnavailable(),
    });
    return;
  }

  const village = await getVillageAt(serverKey, coords.x, coords.y);

  if (!village) {
    await interaction.editReply({
      content: `Village at coordinates (${coords.x}|${coords.y}) was not found.`,
    });
    return;
  }

  const rallyLink = getRallyPointLink(serverKey, village.targetMapId, SendType.reinforce);
  const tribeName = getTribeName(village.tribe);
  const embed = buildVillageEmbed(village, coords, rallyLink, tribeName);

  await interaction.editReply({ embeds: [embed] });
}

async function handlePlayerLookup(
  interaction: ChatInputCommandInteraction,
  serverKey: string,
  playerName: string
): Promise<void> {
  await withRetry(() => interaction.deferReply());

  const dataReady = await ensureMapData(serverKey);
  if (!dataReady) {
    await interaction.editReply({
      content: errors.mapUnavailable(),
    });
    return;
  }

  // Search for matching players
  const matchingPlayers = await searchPlayersByName(serverKey, playerName, 25);

  if (matchingPlayers.length === 0) {
    await interaction.editReply({
      content: `Player "${playerName}" was not found.`,
    });
    return;
  }

  if (matchingPlayers.length === 1) {
    // Single match - show full details
    await showPlayerDetails(interaction, serverKey, matchingPlayers[0]);
    return;
  }

  // Multiple matches - show select menu
  const options = matchingPlayers.map((player) =>
    new StringSelectMenuOptionBuilder()
      .setLabel(player.playerName)
      .setDescription(
        `${player.totalPopulation.toLocaleString()} pop, ${player.villageCount} villages`
      )
      .setValue(player.playerId.toString())
  );

  const selectMenu = new StringSelectMenuBuilder()
    .setCustomId(PLAYER_SELECT_ID)
    .setPlaceholder("Select a player...")
    .addOptions(options);

  const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(selectMenu);

  const response = await interaction.editReply({
    content: `Found ${matchingPlayers.length} players named "${playerName}". Choose one:`,
    components: [row],
  });
  activePickers.add(response.id);

  // Wait for selection (60 second timeout)
  try {
    const selectInteraction = await response.awaitMessageComponent({
      componentType: ComponentType.StringSelect,
      filter: (i) => i.user.id === interaction.user.id && i.customId === PLAYER_SELECT_ID,
      time: 60_000,
    });

    const selectedPlayerId = parseInt(selectInteraction.values[0], 10);
    const selectedPlayer = matchingPlayers.find((p) => p.playerId === selectedPlayerId);

    await selectInteraction.deferUpdate();

    if (selectedPlayer) {
      await showPlayerDetails(interaction, serverKey, selectedPlayer);
    }
  } catch {
    // Timeout - remove the select menu
    await interaction.editReply({
      content: "Timed out. Run the command again.",
      components: [],
    });
  } finally {
    activePickers.delete(response.id);
  }
}

async function showPlayerDetails(
  interaction: ChatInputCommandInteraction,
  serverKey: string,
  player: PlayerSearchResult
): Promise<void> {
  // Get all villages for this player by name (more reliable than by ID)
  const villages = await getVillagesByPlayerName(serverKey, player.playerName);

  if (villages.length === 0) {
    await interaction.editReply({
      content: "No villages found for this player.",
      components: [],
    });
    return;
  }

  const embed = buildPlayerEmbed(player, villages, serverKey);

  await interaction.editReply({
    content: null,
    embeds: [embed],
    components: [],
  });
}

async function handlePlayerIdLookup(
  interaction: ChatInputCommandInteraction,
  serverKey: string,
  playerId: number
): Promise<void> {
  await withRetry(() => interaction.deferReply());

  const dataReady = await ensureMapData(serverKey);
  if (!dataReady) {
    await interaction.editReply({
      content: errors.mapUnavailable(),
    });
    return;
  }

  const player = await getPlayerById(serverKey, playerId);
  if (!player) {
    await interaction.editReply({
      content: `Player with ID ${playerId} was not found.`,
    });
    return;
  }

  const villages = await getVillagesByPlayerId(serverKey, playerId);
  if (villages.length === 0) {
    await interaction.editReply({
      content: "No villages found for this player.",
    });
    return;
  }

  const embed = buildPlayerEmbed(player, villages, serverKey);

  await interaction.editReply({
    embeds: [embed],
  });
}
