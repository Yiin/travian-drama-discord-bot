import { useQuery } from "@tanstack/react-query";
import { overviewQuery } from "./queries";
import type { ScopeValue } from "./scope";

/**
 * The server's time zone (`/setup timezone`), or undefined while unknown.
 * shortcut: read from `S/overview` until `GET /api/me/guilds` carries it
 * (bead travian-drama-discord-bot-9w8.9); then read `guild.timezone`.
 */
export function useServerTimezone(scope: ScopeValue | null): string | undefined {
  const fromGuild = scope && "timezone" in scope.guild ? (scope.guild as { timezone?: string | null }).timezone : undefined;
  const { data } = useQuery({ ...overviewQuery(scope?.guild.id ?? "", scope?.confed ?? ""), enabled: Boolean(scope) && !fromGuild });
  return fromGuild ?? data?.timezone ?? undefined;
}
