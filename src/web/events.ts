import { onChange, type Change } from "../db/changes";
import { parseScopeKey } from "../config/scope";
import { MAIN_CONFED } from "./context";

/** A TanStack Query key prefix the browser should refetch. */
export type QueryKey = string[];

/** Tables whose key is a scope key (`guildId` or `guildId:confedId`), and the query each feeds. */
const SCOPED_TABLES: Record<string, string[]> = {
  stack_queue: ["stack", "overview"],
  def_calls: ["def-calls", "overview"],
  push_requests: ["pushes", "overview"],
  scout_requests: ["scouts", "overview"],
  action_history: ["history", "activity"],
  defense_stats: ["stats"],
  push_stats: ["push-stats"],
};

/** Tables keyed by guild ID. */
const GUILD_TABLES: Record<string, string[]> = {
  guild_config: ["setup", "guilds", "me"],
  player_accounts: ["accounts", "members"],
};

/** Where a change goes: one guild, or every guild when the key does not name one. */
export interface Invalidation {
  guildId: string | null;
  keys: QueryKey[];
}

/**
 * Maps a store write to the queries it makes stale (design "Live updates").
 * Returns null for tables the web does not show.
 */
export function invalidationFor(change: Change): Invalidation | null {
  const scoped = SCOPED_TABLES[change.table];
  if (scoped) {
    const scope = parseScopeKey(change.key);
    const confed = scope.confedId ?? MAIN_CONFED;
    return { guildId: scope.guildId, keys: scoped.map((name) => [name, scope.guildId, confed]) };
  }
  const guildWide = GUILD_TABLES[change.table];
  if (guildWide) return { guildId: change.key, keys: guildWide.map((name) => [name, change.key]) };
  // Reminder rows are keyed by reminder ID, which does not name the guild. The
  // event carries no data, so telling every guild is safe.
  if (change.table === "reminders") return { guildId: null, keys: [["reminders"]] };
  // A new world start moves rows between worlds for every guild on that key.
  if (change.table === "worlds") return { guildId: null, keys: [["stats"], ["push-stats"]] };
  return null;
}

export interface Subscriber {
  guildId: string;
  userId: string;
  send(event: string, data: string): void;
  close?: () => void;
}

export const COALESCE_MS = 250;
export const HEARTBEAT_MS = 25_000;
export const RECHECK_MS = 60_000;

/**
 * Fans change-bus events out to SSE subscribers. Keys for one guild are
 * gathered for 250 ms and sent as one `invalidate` event, so a burst of writes
 * costs one refetch per query.
 */
export class EventHub {
  private subscribers = new Map<string, Set<Subscriber>>();
  private pending = new Map<string, Map<string, QueryKey>>();
  private timers = new Map<string, NodeJS.Timeout>();
  private stop: () => void;

  constructor() {
    this.stop = onChange((change) => this.handle(change));
  }

  subscribe(subscriber: Subscriber): () => void {
    let set = this.subscribers.get(subscriber.guildId);
    if (!set) this.subscribers.set(subscriber.guildId, (set = new Set()));
    set.add(subscriber);
    return () => {
      set.delete(subscriber);
      if (set.size === 0) this.subscribers.delete(subscriber.guildId);
    };
  }

  /** Stops listening to the change bus, closes subscribers, and drops pending events. */
  close(): void {
    this.stop();
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.pending.clear();
    for (const set of this.subscribers.values()) {
      for (const subscriber of set) subscriber.close?.();
    }
    this.subscribers.clear();
  }

  private handle(change: Change): void {
    const invalidation = invalidationFor(change);
    if (!invalidation) return;
    const guilds = invalidation.guildId ? [invalidation.guildId] : [...this.subscribers.keys()];
    for (const guildId of guilds) {
      if (!this.subscribers.has(guildId)) continue;
      let keys = this.pending.get(guildId);
      if (!keys) this.pending.set(guildId, (keys = new Map()));
      for (const key of invalidation.keys) keys.set(JSON.stringify(key), key);
      if (!this.timers.has(guildId)) this.timers.set(guildId, setTimeout(() => this.flush(guildId), COALESCE_MS));
    }
  }

  private flush(guildId: string): void {
    this.timers.delete(guildId);
    const keys = this.pending.get(guildId);
    this.pending.delete(guildId);
    if (!keys) return;
    const data = JSON.stringify({ keys: [...keys.values()] });
    for (const subscriber of this.subscribers.get(guildId) ?? []) subscriber.send("invalidate", data);
  }
}
