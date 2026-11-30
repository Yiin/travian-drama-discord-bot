import { useEffect, useSyncExternalStore } from "react";
import type { QueryClient, QueryKey } from "@tanstack/react-query";

/**
 * Live updates (design "Live updates"): one EventSource per viewed guild. The
 * server sends `invalidate` with query keys; matching queries refetch. The
 * event carries no data, so every refetch goes through the normal read route.
 */

export type LiveStatus = "connecting" | "live" | "offline";

let status: LiveStatus = "offline";
const listeners = new Set<() => void>();
function setStatus(next: LiveStatus) {
  if (next === status) return;
  status = next;
  for (const listener of listeners) listener();
}

export function useLiveStatus(): LiveStatus {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => status,
  );
}

/** Query names the server does not send but that show the same data. */
const ALIASES: Record<string, string[]> = { activity: ["overview"], history: ["overview"] };

/**
 * True when an event key covers a query key. Keys compare position by position
 * up to the shorter one, so `["guilds", g]` refreshes `["guilds"]` and
 * `["me", g]` refreshes `["me", g, confed]`.
 */
export function matchesKey(queryKey: QueryKey, eventKey: readonly string[]): boolean {
  const names = [eventKey[0], ...(ALIASES[eventKey[0]] ?? [])];
  if (!names.includes(queryKey[0] as string)) return false;
  const n = Math.min(queryKey.length, eventKey.length);
  for (let i = 1; i < n; i++) if (queryKey[i] !== eventKey[i]) return false;
  return true;
}

export function invalidateKeys(client: QueryClient, keys: readonly (readonly string[])[]) {
  return client.invalidateQueries({ predicate: (query) => keys.some((key) => matchesKey(query.queryKey, key)) });
}

const RETRY_MS = [1_000, 3_000, 10_000, 30_000];

/** Opens the SSE stream for a guild while mounted. Reconnects with backoff and refetches after a gap. */
export function useLiveEvents(client: QueryClient, guildId: string | undefined) {
  useEffect(() => {
    if (!guildId || typeof EventSource === "undefined") return;
    let source: EventSource | null = null;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wasLive = false;
    let closed = false;

    const connect = () => {
      setStatus("connecting");
      source = new EventSource(`/api/events?guild=${encodeURIComponent(guildId)}`, { withCredentials: true });
      source.addEventListener("ready", () => {
        attempt = 0;
        setStatus("live");
        // Events sent while we were away are lost: refetch this guild's data.
        if (wasLive) void client.invalidateQueries({ predicate: (q) => q.queryKey.includes(guildId) || q.queryKey[0] === "guilds" });
        wasLive = true;
      });
      source.addEventListener("invalidate", (event) => {
        try {
          const { keys } = JSON.parse((event as MessageEvent<string>).data) as { keys: string[][] };
          void invalidateKeys(client, keys);
        } catch {
          // A malformed event changes nothing; the next one will.
        }
      });
      source.onerror = () => {
        if (source?.readyState === EventSource.CONNECTING) return setStatus("connecting");
        // Closed for good (401, 404, or the server went away): retry ourselves.
        source?.close();
        setStatus("offline");
        if (closed) return;
        timer = setTimeout(connect, RETRY_MS[Math.min(attempt++, RETRY_MS.length - 1)]);
      };
    };

    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      source?.close();
      setStatus("offline");
    };
  }, [client, guildId]);
}
