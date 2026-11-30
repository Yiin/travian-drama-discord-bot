import { Client, DiscordAPIError, GuildMember, PermissionFlagsBits, PermissionsBitField, RESTJSONErrorCodes } from "discord.js";

/** What the web needs to know about one member of one guild (design D5). */
export interface DirectoryMember {
  userId: string;
  guildId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  /** Role IDs as Discord lists them, including the @everyone role (the guild ID). */
  roleIds: string[];
  /** Guild-level permission bits. The guild owner has every bit, as in Discord. */
  permissions: bigint;
  /** Whether the member can see this channel or category (design D7). */
  canView(channelId: string): boolean;
}

/** Looks up guild members for the web. The bot's own client answers; no user token is kept. */
export interface MemberDirectory {
  /** The member, or null when the user is not in the guild (or the bot is not). */
  member(guildId: string, userId: string): Promise<DirectoryMember | null>;
  /** Members whose name starts with `query`, for the member picker. */
  search(guildId: string, query: string, limit: number): Promise<DirectoryMember[]>;
}

const CACHE_MS = 60_000;

/** Discord error codes that mean "this user is not a member here". */
const NOT_MEMBER_CODES = new Set<number | string>([RESTJSONErrorCodes.UnknownMember, RESTJSONErrorCodes.UnknownUser]);

function fromGuildMember(member: GuildMember): DirectoryMember {
  const roleIds = [...member.roles.cache.keys()];
  if (!roleIds.includes(member.guild.id)) roleIds.push(member.guild.id);
  return {
    userId: member.id,
    guildId: member.guild.id,
    username: member.user.username,
    displayName: member.displayName,
    avatarUrl: member.displayAvatarURL({ size: 64 }),
    roleIds,
    permissions: member.permissions.bitfield,
    canView: (channelId) =>
      member.guild.channels.cache.get(channelId)?.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel) ?? false,
  };
}

/**
 * Members fetched over REST through the bot client (no privileged intent),
 * cached 60 s. "Not a member" is cached too, so a stranger costs one fetch a minute.
 */
export class DiscordMemberDirectory implements MemberDirectory {
  private cache = new Map<string, { value: DirectoryMember | null; expires: number }>();

  constructor(
    private client: Client,
    private now: () => number = Date.now
  ) {}

  async member(guildId: string, userId: string): Promise<DirectoryMember | null> {
    const key = `${guildId}:${userId}`;
    const hit = this.cache.get(key);
    if (hit && hit.expires > this.now()) return hit.value;

    const guild = this.client.guilds.cache.get(guildId);
    let value: DirectoryMember | null = null;
    if (guild) {
      try {
        value = fromGuildMember(await guild.members.fetch({ user: userId, force: true }));
      } catch (error) {
        // Any other error (network, rate limit) is not cached, so the next call retries.
        if (!(error instanceof DiscordAPIError && NOT_MEMBER_CODES.has(error.code))) throw error;
      }
    }
    this.cache.set(key, { value, expires: this.now() + CACHE_MS });
    return value;
  }

  async search(guildId: string, query: string, limit: number): Promise<DirectoryMember[]> {
    const guild = this.client.guilds.cache.get(guildId);
    if (!guild || !query) return [];
    const found = await guild.members.search({ query, limit });
    return [...found.values()].map(fromGuildMember);
  }
}

export interface FakeMember {
  userId: string;
  username?: string;
  roleIds?: string[];
  permissions?: bigint;
  /** Guild owner: every permission bit, as Discord reports it. */
  owner?: boolean;
  /** Channels and categories this member cannot see. Ignored for Administrator. */
  hiddenChannels?: string[];
}

/** In-memory directory for tests and `npm run web:dev`. */
export class FakeMemberDirectory implements MemberDirectory {
  private members = new Map<string, DirectoryMember>();

  add(guildId: string, fake: FakeMember): this {
    const permissions = fake.owner ? PermissionsBitField.All : fake.permissions ?? 0n;
    const admin = (permissions & PermissionFlagsBits.Administrator) !== 0n;
    const hidden = new Set(fake.hiddenChannels ?? []);
    const roleIds = [...(fake.roleIds ?? [])];
    if (!roleIds.includes(guildId)) roleIds.push(guildId);
    const username = fake.username ?? `user${fake.userId}`;
    this.members.set(`${guildId}:${fake.userId}`, {
      userId: fake.userId,
      guildId,
      username,
      displayName: username,
      avatarUrl: null,
      roleIds,
      permissions,
      canView: (channelId) => admin || !hidden.has(channelId),
    });
    return this;
  }

  remove(guildId: string, userId: string): void {
    this.members.delete(`${guildId}:${userId}`);
  }

  async member(guildId: string, userId: string): Promise<DirectoryMember | null> {
    return this.members.get(`${guildId}:${userId}`) ?? null;
  }

  async search(guildId: string, query: string, limit: number): Promise<DirectoryMember[]> {
    const q = query.toLowerCase();
    return [...this.members.values()]
      .filter((m) => m.guildId === guildId && m.displayName.toLowerCase().startsWith(q))
      .slice(0, limit);
  }
}

export interface UserSummary {
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

export const MAX_RESOLVED_USERS = 100;

/** Names and avatars for up to `MAX_RESOLVED_USERS` IDs. Members who left the server are missing from the result. */
export async function resolveUsers(
  directory: MemberDirectory,
  guildId: string,
  userIds: string[]
): Promise<Record<string, UserSummary>> {
  const unique = [...new Set(userIds)].slice(0, MAX_RESOLVED_USERS);
  const resolved = await Promise.all(unique.map((id) => directory.member(guildId, id).catch(() => null)));
  const out: Record<string, UserSummary> = {};
  for (const [i, member] of resolved.entries()) {
    if (!member) continue;
    out[unique[i]] = { username: member.username, displayName: member.displayName, avatarUrl: member.avatarUrl };
  }
  return out;
}
