import { ChannelType, Client } from "discord.js";

interface FakeRawMessage {
  id: string;
  type: number;
  channel_id: string;
  author: {
    id: string;
    username: string;
    discriminator: string;
    avatar: null;
    bot: true;
  };
  content: string;
  timestamp: string;
  edited_timestamp: string | null;
  tts: boolean;
  mention_everyone: boolean;
  mentions: never[];
  mention_roles: never[];
  attachments: never[];
  embeds: unknown[];
  pinned: boolean;
  flags: number;
  components: never[];
}

interface FakeRawThread {
  id: string;
  type: ChannelType.PublicThread;
  guild_id: string;
  parent_id: string;
  owner_id: string;
  name: string;
  last_message_id: string | null;
  message_count: number;
  member_count: number;
  rate_limit_per_user: number;
  thread_metadata: {
    archived: boolean;
    auto_archive_duration: number;
    archive_timestamp: string;
    locked: boolean;
  };
}

const BOT_AUTHOR = {
  id: "100000000000000000",
  username: "drama-dev",
  discriminator: "0",
  avatar: null,
  bot: true as const,
};

function asRecord(body: unknown): Record<string, unknown> {
  return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
}

/**
 * Replaces `client.rest.request` on this dev client with an in-memory responder
 * so actions that post panels, cards, or threads succeed offline without a bot
 * token. Scoped to one `Client` instance so tests using bare fake clients stay
 * untouched.
 */
export function installDevRestStub(client: Client): Client {
  let seq = 900000000000000000n;
  const nextId = (): string => {
    seq += 1n;
    return seq.toString();
  };

  const messages = new Map<string, FakeRawMessage>();
  const threads = new Map<string, FakeRawThread>();

  function guildIdForChannel(channelId: string): string {
    const cached = client.channels.cache.get(channelId);
    if (cached && "guildId" in cached && typeof cached.guildId === "string") {
      return cached.guildId;
    }
    return threads.get(channelId)?.guild_id ?? client.guilds.cache.first()?.id ?? "0";
  }

  function makeMessage(channelId: string, id: string, body: Record<string, unknown>): FakeRawMessage {
    return {
      id,
      type: 0,
      channel_id: channelId,
      author: BOT_AUTHOR,
      content: typeof body.content === "string" ? body.content : "",
      timestamp: new Date().toISOString(),
      edited_timestamp: null,
      tts: false,
      mention_everyone: false,
      mentions: [],
      mention_roles: [],
      attachments: [],
      embeds: Array.isArray(body.embeds) ? body.embeds : [],
      pinned: false,
      flags: typeof body.flags === "number" ? body.flags : 0,
      components: [],
    };
  }

  function makeThread(parentId: string, body: Record<string, unknown>, id = nextId()): FakeRawThread {
    return {
      id,
      type: ChannelType.PublicThread,
      guild_id: guildIdForChannel(parentId),
      parent_id: parentId,
      owner_id: BOT_AUTHOR.id,
      name: typeof body.name === "string" && body.name.length > 0 ? body.name : `thread-${id}`,
      last_message_id: null,
      message_count: 0,
      member_count: 1,
      rate_limit_per_user: 0,
      thread_metadata: {
        archived: false,
        auto_archive_duration: typeof body.auto_archive_duration === "number" ? body.auto_archive_duration : 10080,
        archive_timestamp: new Date().toISOString(),
        locked: false,
      },
    };
  }

  client.rest.request = async (options) => {
    const method = String(options.method).toUpperCase();
    const route = options.fullRoute.split("?")[0];
    const body = asRecord(options.body);

    // POST /channels/:id/messages/:mid/threads or POST /channels/:id/threads
    const threadMatch = route.match(/^\/channels\/(\d+)(?:\/messages\/\d+)?\/threads$/);
    if (threadMatch && method === "POST") {
      const thread = makeThread(threadMatch[1], body);
      threads.set(thread.id, thread);
      return thread;
    }

    // POST /channels/:id/messages, GET /channels/:id/messages
    const messagesMatch = route.match(/^\/channels\/(\d+)\/messages$/);
    if (messagesMatch) {
      const channelId = messagesMatch[1];
      if (method === "POST") {
        const msg = makeMessage(channelId, nextId(), body);
        messages.set(`${channelId}:${msg.id}`, msg);
        const thread = threads.get(channelId);
        if (thread) {
          thread.last_message_id = msg.id;
          thread.message_count += 1;
        }
        return msg;
      }
      if (method === "GET") {
        const list: FakeRawMessage[] = [];
        for (const msg of messages.values()) {
          if (msg.channel_id === channelId) list.push(msg);
        }
        return list.reverse();
      }
    }

    // GET / PATCH / DELETE /channels/:id/messages/:mid
    const messageMatch = route.match(/^\/channels\/(\d+)\/messages\/(\d+)$/);
    if (messageMatch) {
      const [, channelId, messageId] = messageMatch;
      const key = `${channelId}:${messageId}`;
      if (method === "GET") {
        const existing = messages.get(key) ?? makeMessage(channelId, messageId, {});
        messages.set(key, existing);
        return existing;
      }
      if (method === "PATCH") {
        const existing = messages.get(key) ?? makeMessage(channelId, messageId, {});
        const updated: FakeRawMessage = {
          ...existing,
          content: typeof body.content === "string" ? body.content : body.content === null ? "" : existing.content,
          embeds: Array.isArray(body.embeds) ? body.embeds : existing.embeds,
          flags: typeof body.flags === "number" ? body.flags : existing.flags,
          edited_timestamp: new Date().toISOString(),
        };
        messages.set(key, updated);
        return updated;
      }
      if (method === "DELETE") {
        messages.delete(key);
        return null;
      }
    }

    // GET / PATCH / DELETE /channels/:id
    const channelMatch = route.match(/^\/channels\/(\d+)$/);
    if (channelMatch) {
      const channelId = channelMatch[1];
      if (method === "GET") {
        return threads.get(channelId) ?? {};
      }
      if (method === "PATCH") {
        const existing = threads.get(channelId);
        if (!existing) return {};
        if (typeof body.name === "string") existing.name = body.name;
        if (typeof body.archived === "boolean") {
          existing.thread_metadata.archived = body.archived;
          existing.thread_metadata.archive_timestamp = new Date().toISOString();
        }
        if (typeof body.locked === "boolean") {
          existing.thread_metadata.locked = body.locked;
        }
        return existing;
      }
      if (method === "DELETE") {
        const existing = threads.get(channelId);
        threads.delete(channelId);
        return existing ?? {};
      }
    }

    return {};
  };

  return client;
}
