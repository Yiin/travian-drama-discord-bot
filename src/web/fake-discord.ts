import { ChannelType, Client } from "discord.js";

export interface FakeRole {
  id: string;
  name: string;
  color?: number;
  position?: number;
}

export interface FakeChannel {
  id: string;
  name: string;
  /** Text channel by default. */
  type?: ChannelType.GuildText | ChannelType.GuildCategory;
  parentId?: string;
}

export interface FakeGuild {
  id: string;
  name: string;
  ownerId?: string;
  roles?: FakeRole[];
  channels?: FakeChannel[];
}

/**
 * A real discord.js `Client` that never logs in, with guilds, roles and
 * channels put straight into its cache. For tests and `npm run web:dev`.
 * REST calls fail at once (no token), so an action that edits a panel logs an
 * error instead of reaching Discord.
 */
export function createFakeClient(guilds: FakeGuild[]): Client {
  const client = new Client({ intents: [] });
  for (const guild of guilds) {
    const roles = [{ id: guild.id, name: "@everyone", color: 0, position: 0 }, ...(guild.roles ?? [])];
    // `_add` is discord.js's own cache entry point for gateway data.
    (client.guilds as unknown as { _add(data: unknown): unknown })._add({
      id: guild.id,
      name: guild.name,
      icon: null,
      owner_id: guild.ownerId ?? "0",
      features: [],
      roles: roles.map((role, i) => ({
        id: role.id,
        name: role.name,
        color: role.color ?? 0,
        colors: { primary_color: role.color ?? 0, secondary_color: null, tertiary_color: null },
        position: role.position ?? i,
        permissions: "0",
        hoist: false,
        managed: false,
        mentionable: false,
      })),
      channels: (guild.channels ?? []).map((channel, i) => ({
        id: channel.id,
        name: channel.name,
        type: channel.type ?? ChannelType.GuildText,
        parent_id: channel.parentId ?? null,
        position: i,
        permission_overwrites: [],
      })),
    });
  }
  return client;
}
