import fs from "fs";
import path from "path";
import initSqlJs from "sql.js";
import { ChannelType, PermissionFlagsBits } from "discord.js";
import { addConfed, getGuildConfig, setConfedSetting, setPermissionRoles, setServerKey } from "../config/guild-config";
import { BOT_OWNER_IDS } from "../config/owners";
import { addRequest as addDefCall, reportTroopsSent as reportDefCallTroops } from "../services/def-calls";
import { addRequest as addStackRequest, getGuildDefenseData, reportTroopsSent as reportStackTroops } from "../services/defense-requests";
import { getMapsDir, VillageData } from "../services/map-data";
import { recordMapDownloadSuccess } from "../services/map-status";
import { addSitter, setAccount } from "../services/player-accounts";
import { addPushRequest, reportResourcesSent } from "../services/push-requests";
import { addScoutRequest } from "../services/scout-requests";
import type { PushStatsContribution } from "../services/push-stats";
import type { StatsContribution } from "../services/stats";
import { registerWorld, worldsOfKey } from "../services/worlds";
import { docStore, transaction } from "../db";
import { FakeMember, FakeMemberDirectory } from "./directory";
import { createFakeClient } from "./fake-discord";

export const DEV_SERVER_KEY = "ts31.x3.europe";

function mapId(x: number, y: number): number {
  return (200 - y) * 401 + (x + 201);
}

/**
 * Small offline map snapshot for `npm run web:dev`: covers every seeded request
 * coordinate plus extra villages so lookup and request creation find real rows.
 */
export const DEV_VILLAGES: readonly VillageData[] = [
  { targetMapId: mapId(12, -34), x: 12, y: -34, tribe: 3, villageId: 1001, playerId: 101, villageName: "Falcon Peak", playerName: "Kestrel", allianceId: 10, allianceName: "DRAMA", population: 940 },
  { targetMapId: mapId(2, 2), x: 2, y: 2, tribe: 3, villageId: 1002, playerId: 101, villageName: "Capital", playerName: "Kestrel", allianceId: 10, allianceName: "DRAMA", population: 1480 },
  { targetMapId: mapId(10, 20), x: 10, y: 20, tribe: 3, villageId: 1003, playerId: 101, villageName: "South Outpost", playerName: "Kestrel", allianceId: 10, allianceName: "DRAMA", population: 640 },
  { targetMapId: mapId(-3, 57), x: -3, y: 57, tribe: 1, villageId: 2001, playerId: 102, villageName: "Thornwall", playerName: "Ivy", allianceId: 10, allianceName: "DRAMA", population: 1120 },
  { targetMapId: mapId(14, -30), x: 14, y: -30, tribe: 1, villageId: 2002, playerId: 102, villageName: "Bramble Keep", playerName: "Ivy", allianceId: 10, allianceName: "DRAMA", population: 1350 },
  { targetMapId: mapId(-15, 25), x: -15, y: 25, tribe: 1, villageId: 2003, playerId: 102, villageName: "West Gate", playerName: "Ivy", allianceId: 10, allianceName: "DRAMA", population: 790 },
  { targetMapId: mapId(88, 2), x: 88, y: 2, tribe: 2, villageId: 3001, playerId: 103, villageName: "Ironhold", playerName: "Bram", allianceId: 10, allianceName: "DRAMA", population: 860 },
  { targetMapId: mapId(-5, 60), x: -5, y: 60, tribe: 2, villageId: 3002, playerId: 103, villageName: "Northwatch", playerName: "Bram", allianceId: 10, allianceName: "DRAMA", population: 720 },
  { targetMapId: mapId(101, -88), x: 101, y: -88, tribe: 2, villageId: 4001, playerId: 201, villageName: "Hammer Forge", playerName: "Valkyrie", allianceId: 20, allianceName: "FOE", population: 1210 },
  { targetMapId: mapId(30, -40), x: 30, y: -40, tribe: 2, villageId: 4002, playerId: 201, villageName: "Red Bastion", playerName: "Valkyrie", allianceId: 20, allianceName: "FOE", population: 980 },
  { targetMapId: mapId(0, 0), x: 0, y: 0, tribe: 5, villageId: 5001, playerId: 1, villageName: "World Wonder", playerName: "Natars", allianceId: 0, allianceName: "", population: 500 },
];

/**
 * One seeded world for tests and `npm run web:dev`: a set-up guild with a
 * hidden confed, a second guild, and one member per permission case.
 */
export const DEV = {
  guild: "100000000000000001",
  otherGuild: "100000000000000002",
  roles: { request: "200000000000000001", manage: "200000000000000002" },
  channels: {
    defense: "300000000000000001",
    defCalls: "300000000000000002",
    push: "300000000000000003",
    scout: "300000000000000004",
    confedCategory: "300000000000000010",
    confedDefense: "300000000000000011",
  },
  users: {
    plain: "400000000000000001",
    requester: "400000000000000002",
    manager: "400000000000000003",
    admin: "400000000000000004",
    owner: "400000000000000005",
    manageChannels: "400000000000000006",
    manageGuild: "400000000000000007",
    botOwner: BOT_OWNER_IDS[0],
  },
} as const;

const DEV_GUILD_MEMBERS: readonly FakeMember[] = [
  { userId: DEV.users.plain, username: "plain", hiddenChannels: [DEV.channels.confedCategory] },
  { userId: DEV.users.requester, username: "requester", roleIds: [DEV.roles.request] },
  { userId: DEV.users.manager, username: "manager", roleIds: [DEV.roles.request, DEV.roles.manage] },
  { userId: DEV.users.admin, username: "admin", permissions: PermissionFlagsBits.Administrator },
  { userId: DEV.users.owner, username: "owner", owner: true },
  { userId: DEV.users.manageChannels, username: "channels", permissions: PermissionFlagsBits.ManageChannels },
  { userId: DEV.users.manageGuild, username: "guildmod", permissions: PermissionFlagsBits.ManageGuild },
  { userId: DEV.users.botOwner, username: "botowner", hiddenChannels: [DEV.channels.confedCategory] },
];

const DEV_OTHER_GUILD_MEMBERS: readonly FakeMember[] = [
  { userId: DEV.users.admin, username: "admin", owner: true },
  // Non-admin member on the unconfigured guild so web:dev & E2E can render the non-admin "Ask an admin" setup banner.
  { userId: DEV.users.manager, username: "manager" },
];

function seedCachedMembers(client: ReturnType<typeof createFakeClient>, guildId: string, members: readonly FakeMember[]): void {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return;
  const manager = guild.members as unknown as { _add(data: unknown): unknown };
  const joinedAt = new Date().toISOString();
  for (const m of members) {
    const username = m.username ?? `user${m.userId}`;
    manager._add({
      user: { id: m.userId, username, global_name: null, discriminator: "0", avatar: null },
      nick: null,
      roles: m.roleIds ?? [],
      joined_at: joinedAt,
      deaf: false,
      mute: false,
    });
  }
}

export function createDevClient() {
  const c = DEV.channels;
  const client = createFakeClient([
    {
      id: DEV.guild,
      name: "Drama Dev",
      ownerId: DEV.users.owner,
      roles: [
        { id: DEV.roles.request, name: "Requesters", color: 0x3498db },
        { id: DEV.roles.manage, name: "Officers", color: 0xe67e22 },
      ],
      channels: [
        { id: c.defense, name: "stack" },
        { id: c.defCalls, name: "def-calls" },
        { id: c.push, name: "push" },
        { id: c.scout, name: "scout" },
        { id: c.confedCategory, name: "BBCTM", type: ChannelType.GuildCategory },
        { id: c.confedDefense, name: "bbctm-stack", parentId: c.confedCategory },
      ],
    },
    { id: DEV.otherGuild, name: "Other Server", ownerId: DEV.users.admin },
  ]);
  seedCachedMembers(client, DEV.guild, DEV_GUILD_MEMBERS);
  seedCachedMembers(client, DEV.otherGuild, DEV_OTHER_GUILD_MEMBERS);
  return client;
}

/** Members of the dev guild. The plain member cannot see the confed category. */
export function createDevDirectory(): FakeMemberDirectory {
  const directory = new FakeMemberDirectory();
  for (const m of DEV_GUILD_MEMBERS) directory.add(DEV.guild, m);
  for (const m of DEV_OTHER_GUILD_MEMBERS) directory.add(DEV.otherGuild, m);
  return directory;
}

/** Sets up the dev guild once: server key, the four main channels, a confed and both permission lists. */
export function seedDevData(): void {
  if (getGuildConfig(DEV.guild).serverKey) return;
  const c = DEV.channels;
  const main = { guildId: DEV.guild };
  setServerKey(DEV.guild, DEV_SERVER_KEY);
  setConfedSetting(main, "defenseChannelId", c.defense);
  setConfedSetting(main, "defCallsChannelId", c.defCalls);
  setConfedSetting(main, "pushChannelId", c.push);
  setConfedSetting(main, "scoutChannelId", c.scout);
  const confed = addConfed(DEV.guild, "BBCTM", c.confedCategory);
  setConfedSetting({ guildId: DEV.guild, confedId: confed.id }, "defenseChannelId", c.confedDefense);
  setPermissionRoles(DEV.guild, "request", [DEV.roles.request]);
  setPermissionRoles(DEV.guild, "manage", [DEV.roles.manage]);
}

/**
 * Seeds a small offline sql.js map snapshot into `getMapsDir()` so lookup and
 * request actions succeed in `npm run web:dev` without downloading from Travian.
 */
export async function seedDevMap(
  serverKey = DEV_SERVER_KEY,
  villages: readonly VillageData[] = DEV_VILLAGES,
): Promise<void> {
  const mapsDir = getMapsDir();
  fs.mkdirSync(mapsDir, { recursive: true });
  const hash = serverKey.replace(/\./g, "_");
  const dbPath = path.join(mapsDir, `${hash}.db`);
  const metaPath = path.join(mapsDir, `${hash}.meta.json`);

  if (!fs.existsSync(dbPath)) {
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    try {
      db.run(`
        CREATE TABLE IF NOT EXISTS villages (
          targetMapId INTEGER PRIMARY KEY,
          x INTEGER NOT NULL,
          y INTEGER NOT NULL,
          tribe INTEGER,
          villageId INTEGER,
          playerId INTEGER,
          villageName TEXT,
          playerName TEXT,
          allianceId INTEGER,
          allianceName TEXT,
          population INTEGER
        )
      `);
      db.run("CREATE INDEX IF NOT EXISTS idx_coords ON villages (x, y)");
      const stmt = db.prepare(`
        INSERT OR REPLACE INTO villages
        (targetMapId, x, y, tribe, villageId, playerId, villageName, playerName, allianceId, allianceName, population)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const v of villages) {
        stmt.run([
          v.targetMapId,
          v.x,
          v.y,
          v.tribe,
          v.villageId,
          v.playerId,
          v.villageName,
          v.playerName,
          v.allianceId,
          v.allianceName,
          v.population,
        ]);
      }
      stmt.free();
      fs.writeFileSync(dbPath, Buffer.from(db.export()));
    } finally {
      db.close();
    }
  }

  // Keep the snapshot fresh on every dev boot so ensureMapData never tries to fetch over HTTPS.
  fs.writeFileSync(metaPath, JSON.stringify({ lastUpdated: Date.now() }));
  recordMapDownloadSuccess(serverKey);
}

/**
 * Sample open requests for `npm run web:dev`, so the pages show real counts.
 * Writes the stores directly: the actions need a map download, which dev runs
 * may not reach. Only seeds an empty main confed. Tests build their own worlds.
 */
export function seedDevRequests(): void {
  const main = { guildId: DEV.guild };
  if (getGuildDefenseData(main).requests.length > 0) return;
  const u = DEV.users;
  setAccount(DEV.guild, u.requester, "Kestrel");
  setAccount(DEV.guild, u.manager, "Ivy");
  setAccount(DEV.guild, u.admin, "Bram");
  addSitter(DEV.guild, u.manager, ["Kestrel"]);
  addStackRequest(main, 12, -34, 20000, "anti cav", u.requester);
  addStackRequest(main, -3, 57, 12000, "", u.manager);
  addStackRequest(main, 88, 2, 8000, "", u.admin);
  reportStackTroops(main, 1, u.manager, 14600);
  reportStackTroops(main, 2, u.admin, 3100);
  const nowSec = Math.floor(Date.now() / 1000);
  addDefCall(main, 14, -30, nowSec + 42 * 60, u.manager, "Ivy", "WW hammer", 30000);
  addDefCall(main, -5, 60, nowSec + 4 * 60, u.admin, "Bram");
  reportDefCallTroops(main, 1, "Kestrel", 18250);
  addPushRequest(main, 2, 2, 2_000_000, u.requester, "Kestrel");
  reportResourcesSent(main, 1, "Bram", 1_250_000);
  addScoutRequest(main, { channelId: DEV.channels.scout, x: 101, y: -88, note: "Check for catas", requesterId: u.requester });
}

/** Start of the dev guild's past world (Sep 2025) and its current world (Nov 2026). */
export const DEV_WORLD_STARTS = { past: Date.UTC(2025, 8, 1), current: Date.UTC(2026, 10, 1) } as const;

/**
 * Two known worlds of the dev server key and stats from before the current
 * one: rows in the Sep 2025 world, and rows with no server key from before
 * any known start (the "earlier" world). Runs once.
 */
export function seedDevWorlds(): void {
  if (worldsOfKey(DEV_SERVER_KEY).length > 0) return;
  registerWorld(DEV_SERVER_KEY, DEV_WORLD_STARTS.past, "lobby");
  registerWorld(DEV_SERVER_KEY, DEV_WORLD_STARTS.current, "lobby");
  const day = 24 * 60 * 60 * 1000;
  const u = DEV.users;
  const past = DEV_WORLD_STARTS.past;
  const defense: StatsContribution[] = [
    { userId: u.plain, x: 12, y: -34, troops: 4200, timestamp: past + 20 * day, serverKey: DEV_SERVER_KEY },
    { userId: u.requester, x: 12, y: -34, troops: 2600, timestamp: past + 21 * day, serverKey: DEV_SERVER_KEY },
    { userId: u.manager, x: -3, y: 57, troops: 3100, timestamp: past + 40 * day, serverKey: DEV_SERVER_KEY },
    { userId: u.plain, x: 88, y: 2, troops: 900, timestamp: past + 90 * day, serverKey: DEV_SERVER_KEY },
    // The current world, so its leaderboard is not empty.
    { userId: u.manager, x: 12, y: -34, troops: 1800, timestamp: DEV_WORLD_STARTS.current + 9 * day, serverKey: DEV_SERVER_KEY },
    { userId: u.requester, x: -3, y: 57, troops: 1250, timestamp: DEV_WORLD_STARTS.current + 15 * day, serverKey: DEV_SERVER_KEY },
    { userId: u.manager, x: 88, y: 2, troops: 600, timestamp: DEV_WORLD_STARTS.current + 22 * day, serverKey: DEV_SERVER_KEY },
    // No server key and older than every known start: the "earlier" world.
    { userId: u.manager, x: 2, y: 2, troops: 1500, timestamp: past - 60 * day },
  ];
  const push: PushStatsContribution[] = [
    { accountName: "Kestrel", x: 2, y: 2, resources: 850_000, timestamp: past + 30 * day, serverKey: DEV_SERVER_KEY },
    { accountName: "Ivy", x: 2, y: 2, resources: 400_000, timestamp: past + 31 * day, serverKey: DEV_SERVER_KEY },
  ];
  const defenseStore = docStore<{ contributions: StatsContribution[]; lastReset: number }>("defense_stats", "scope_key");
  const pushStore = docStore<{ contributions: PushStatsContribution[]; lastReset: number }>("push_stats", "scope_key");
  transaction(() => {
    defenseStore.update(DEV.guild, (current) => ({
      contributions: [...defense, ...(current?.contributions ?? [])],
      lastReset: current?.lastReset ?? past - 90 * day,
    }));
    pushStore.update(DEV.guild, (current) => ({
      contributions: [...push, ...(current?.contributions ?? [])],
      lastReset: current?.lastReset ?? past - 90 * day,
    }));
  });
}
