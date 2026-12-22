import { Hono } from "hono";
import { validator } from "hono/validator";
import { errors } from "../../actions/messages";
import { getGuildConfig } from "../../config/guild-config";
import {
  getMapLink,
  getPlayerById,
  getRallyPointLink,
  SendType,
  getTribeName,
  getVillageAt,
  getVillagesByPlayerId,
  searchPlayersByName,
} from "../../services/map-data";
import {
  formatPopulationTrend,
  getPlayerHistory,
  getPlayerHistoryByName,
} from "../../services/population-history";
import { parseCoords, parsePlayerUrl } from "../../utils/parse-coords";
import { isValidServerKey, normalizeServerKey } from "../../utils/server-key";
import type { GuildEnv } from "../env";
import { webError } from "../result";

const lookupQuery = validator("query", (value) => ({
  q: typeof value.q === "string" ? value.q : undefined,
}));

const playerQuery = validator("query", (value) => ({
  serverKey: typeof value.serverKey === "string" ? value.serverKey : undefined,
}));

/** Lookup (`/lookup`): G/lookup, G/players. */
export const guild = new Hono<GuildEnv>()
  .get("/lookup", lookupQuery, async (c) => {
    const q = (c.req.valid("query").q ?? "").trim();
    const config = getGuildConfig(c.var.member.guildId);
    const configuredKey = config.serverKey ?? null;

    if (!q) {
      return c.json({ kind: "empty" as const, serverKey: configuredKey });
    }

    const profileUrl = parsePlayerUrl(q);
    if (profileUrl) {
      const player = await getPlayerById(profileUrl.serverKey, profileUrl.playerId);
      return c.json({
        kind: "players" as const,
        serverKey: profileUrl.serverKey,
        players: player ? [player] : [],
      });
    }

    if (!configuredKey) {
      return c.json({
        kind: "not-configured" as const,
        serverKey: null,
        error: errors.notSetUp(),
      });
    }

    const coords = parseCoords(q);
    if (coords) {
      const village = await getVillageAt(configuredKey, coords.x, coords.y);
      return c.json({
        kind: "village" as const,
        serverKey: configuredKey,
        coords,
        village: village
          ? {
              targetMapId: village.targetMapId,
              villageId: village.villageId,
              x: village.x,
              y: village.y,
              villageName: village.villageName,
              playerId: village.playerId,
              playerName: village.playerName,
              allianceId: village.allianceId,
              allianceName: village.allianceName || null,
              population: village.population,
              tribe: getTribeName(village.tribe),
              rallyUrl: getRallyPointLink(configuredKey, village.targetMapId, SendType.reinforce),
              mapUrl: getMapLink(configuredKey, { x: village.x, y: village.y }),
            }
          : null,
      });
    }

    const players = await searchPlayersByName(configuredKey, q, 25);
    return c.json({
      kind: "players" as const,
      serverKey: configuredKey,
      players,
    });
  })
  .get("/players/:id", playerQuery, async (c) => {
    const rawId = c.req.param("id");
    if (!/^\d+$/.test(rawId)) return webError(c, 400, "⚠️ **Invalid player ID.**");
    const playerId = Number(rawId);

    const rawServerKey = c.req.valid("query").serverKey;
    let serverKey: string | undefined;
    if (rawServerKey) {
      const normalized = normalizeServerKey(rawServerKey);
      if (!isValidServerKey(normalized)) {
        return webError(c, 400, "⚠️ **That is not a Travian server key.** Use the form `ts31.x3.europe` or `finals`.");
      }
      serverKey = normalized;
    } else {
      serverKey = getGuildConfig(c.var.member.guildId).serverKey;
    }

    if (!serverKey) return webError(c, 400, errors.notSetUp());

    const player = await getPlayerById(serverKey, playerId);
    if (!player) return webError(c, 404, "⚠️ **Player not found.**");

    const villages = await getVillagesByPlayerId(serverKey, playerId);
    let history = getPlayerHistory(serverKey, playerId);
    if (history.length === 0) {
      history = getPlayerHistoryByName(serverKey, player.playerName);
    }
    const trend = formatPopulationTrend(history);

    return c.json({
      serverKey,
      player: {
        playerId: player.playerId,
        playerName: player.playerName,
        allianceId: player.allianceId,
        allianceName: player.allianceName || null,
        totalPopulation: player.totalPopulation,
        villageCount: player.villageCount,
        tribe: villages[0] ? getTribeName(villages[0].tribe) : null,
      },
      villages: villages.map((v) => ({
        targetMapId: v.targetMapId,
        villageId: v.villageId,
        x: v.x,
        y: v.y,
        villageName: v.villageName,
        population: v.population,
        tribe: getTribeName(v.tribe),
        rallyUrl: getRallyPointLink(serverKey, v.targetMapId, SendType.reinforce),
        mapUrl: getMapLink(serverKey, { x: v.x, y: v.y }),
      })),
      history,
      trend: {
        totalChange: trend.totalChange,
        changeDirection: trend.changeDirection,
      },
    });
  });
