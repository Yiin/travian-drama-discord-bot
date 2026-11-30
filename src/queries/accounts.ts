import {
  getAccountForUser,
  getAllPlayers,
  getGuildPlayerData,
  isNotPlaying,
} from "../services/player-accounts";

export interface AccountPlayerEntry {
  name: string;
  owners: string[];
  sitters: string[];
}

export interface AccountsQueryResult {
  me: {
    userId: string;
    account: string | null;
    notPlaying: boolean;
    sitting: string[];
  };
  players: AccountPlayerEntry[];
  notPlaying: string[];
}

/** All linked accounts, sitters, not-playing members, and the viewer's own link/sitter state. */
export function queryAccounts(guildId: string, viewerUserId: string): AccountsQueryResult {
  const data = getGuildPlayerData(guildId);
  const players = getAllPlayers(guildId);
  const sitting = Object.entries(data.sitters)
    .filter(([, userIds]) => userIds.includes(viewerUserId))
    .map(([name]) => name)
    .sort((a, b) => a.localeCompare(b));

  return {
    me: {
      userId: viewerUserId,
      account: getAccountForUser(guildId, viewerUserId),
      notPlaying: isNotPlaying(guildId, viewerUserId),
      sitting,
    },
    players,
    notPlaying: [...data.notPlaying],
  };
}
