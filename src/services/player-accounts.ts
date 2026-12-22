import { docStore } from "../db";

export interface GuildPlayerData {
  // Map InGameName -> array of user IDs who have this account
  accounts: Record<string, string[]>;
  // Map InGameName -> array of user IDs who are sitters
  sitters: Record<string, string[]>;
  // Discord user IDs who opted out via "Not playing"
  notPlaying: string[];
  // Discord user ID -> villageId the user last picked to send scouts from
  scoutVillages?: Record<string, number>;
}

/** One row per guild in `player_accounts`. Was `data/player-accounts.json`. */
const store = docStore<GuildPlayerData>("player_accounts", "guild_id");

function getDefaultGuildData(): GuildPlayerData {
  return {
    accounts: {},
    sitters: {},
    notPlaying: [],
  };
}

export function getGuildPlayerData(guildId: string): GuildPlayerData {
  const data = store.get(guildId) ?? getDefaultGuildData();
  if (!data.notPlaying) {
    data.notPlaying = [];
  }
  return data;
}

function saveGuildData(guildId: string, data: GuildPlayerData): void {
  store.put(guildId, data);
}

/**
 * Set user as having an in-game account
 */
export function setAccount(
  guildId: string,
  userId: string,
  inGameName: string
): void {
  const data = getGuildPlayerData(guildId);

  // Remove user from any existing account first
  for (const name of Object.keys(data.accounts)) {
    data.accounts[name] = data.accounts[name].filter((id) => id !== userId);
    if (data.accounts[name].length === 0) {
      delete data.accounts[name];
    }
  }

  // Add to new account
  if (!data.accounts[inGameName]) {
    data.accounts[inGameName] = [];
  }
  if (!data.accounts[inGameName].includes(userId)) {
    data.accounts[inGameName].push(userId);
  }

  // Setting an account implicitly opts the user back in
  data.notPlaying = data.notPlaying.filter((id) => id !== userId);

  saveGuildData(guildId, data);
}

/**
 * Mark a user as not playing — excludes them from the account reminder prompt
 */
export function markNotPlaying(guildId: string, userId: string): void {
  const data = getGuildPlayerData(guildId);
  if (!data.notPlaying.includes(userId)) {
    data.notPlaying.push(userId);
    saveGuildData(guildId, data);
  }
}

/**
 * Check whether a user is marked as not playing
 */
export function isNotPlaying(guildId: string, userId: string): boolean {
  const data = getGuildPlayerData(guildId);
  return data.notPlaying.includes(userId);
}

/**
 * Remove user's account association
 */
export function deleteAccount(guildId: string, userId: string): boolean {
  const data = getGuildPlayerData(guildId);
  let removed = false;

  for (const name of Object.keys(data.accounts)) {
    const before = data.accounts[name].length;
    data.accounts[name] = data.accounts[name].filter((id) => id !== userId);
    if (data.accounts[name].length < before) {
      removed = true;
    }
    if (data.accounts[name].length === 0) {
      delete data.accounts[name];
    }
  }

  if (removed) {
    saveGuildData(guildId, data);
  }
  return removed;
}

/**
 * Get the in-game name for a user (if any)
 */
export function getAccountForUser(
  guildId: string,
  userId: string
): string | null {
  const data = getGuildPlayerData(guildId);
  for (const [name, users] of Object.entries(data.accounts)) {
    if (users.includes(userId)) {
      return name;
    }
  }
  return null;
}

/** The village this user last picked to send scouts from, if any. */
export function getScoutVillage(guildId: string, userId: string): number | undefined {
  return getGuildPlayerData(guildId).scoutVillages?.[userId];
}

export function setScoutVillage(guildId: string, userId: string, villageId: number): void {
  const data = getGuildPlayerData(guildId);
  data.scoutVillages = { ...data.scoutVillages, [userId]: villageId };
  saveGuildData(guildId, data);
}

/**
 * Add user as sitter for specified in-game names
 */
export function addSitter(
  guildId: string,
  userId: string,
  inGameNames: string[]
): string[] {
  const data = getGuildPlayerData(guildId);
  const added: string[] = [];

  for (const name of inGameNames) {
    if (!data.sitters[name]) {
      data.sitters[name] = [];
    }
    if (!data.sitters[name].includes(userId)) {
      data.sitters[name].push(userId);
      added.push(name);
    }
  }

  if (added.length > 0) {
    saveGuildData(guildId, data);
  }
  return added;
}

/**
 * Remove user as sitter for specified in-game names
 */
export function removeSitter(
  guildId: string,
  userId: string,
  inGameNames: string[]
): string[] {
  const data = getGuildPlayerData(guildId);
  const removed: string[] = [];

  for (const name of inGameNames) {
    if (data.sitters[name]) {
      const before = data.sitters[name].length;
      data.sitters[name] = data.sitters[name].filter((id) => id !== userId);
      if (data.sitters[name].length < before) {
        removed.push(name);
      }
      if (data.sitters[name].length === 0) {
        delete data.sitters[name];
      }
    }
  }

  if (removed.length > 0) {
    saveGuildData(guildId, data);
  }
  return removed;
}

/**
 * Rename an in-game account (updates both accounts and sitters maps)
 * Returns true if the account was found and renamed, false otherwise
 */
export function renameAccount(
  guildId: string,
  oldName: string,
  newName: string
): boolean {
  const data = getGuildPlayerData(guildId);
  let renamed = false;

  // Rename in accounts map
  if (data.accounts[oldName]) {
    data.accounts[newName] = data.accounts[oldName];
    delete data.accounts[oldName];
    renamed = true;
  }

  // Rename in sitters map
  if (data.sitters[oldName]) {
    // Merge with existing sitters if newName already has some
    if (data.sitters[newName]) {
      const combined = new Set([
        ...data.sitters[newName],
        ...data.sitters[oldName],
      ]);
      data.sitters[newName] = Array.from(combined);
    } else {
      data.sitters[newName] = data.sitters[oldName];
    }
    delete data.sitters[oldName];
    renamed = true;
  }

  if (renamed) {
    saveGuildData(guildId, data);
  }
  return renamed;
}

/**
 * Get all players with their owners and sitters
 */
export function getAllPlayers(
  guildId: string
): Array<{ name: string; owners: string[]; sitters: string[] }> {
  const data = getGuildPlayerData(guildId);
  const playerNames = new Set<string>([
    ...Object.keys(data.accounts),
    ...Object.keys(data.sitters),
  ]);

  const result: Array<{ name: string; owners: string[]; sitters: string[] }> =
    [];

  for (const name of playerNames) {
    result.push({
      name,
      owners: data.accounts[name] || [],
      sitters: data.sitters[name] || [],
    });
  }

  // Sort alphabetically by name
  result.sort((a, b) => a.name.localeCompare(b.name));

  return result;
}
