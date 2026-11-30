import { useQuery } from "@tanstack/react-query";
import { setupQuery } from "@/pages/setup/api";
import { overviewQuery } from "./queries";
import type { ScopeValue } from "./scope";

/**
 * The server's time zone (`/setup timezone`), or undefined while unknown.
 * shortcut: no member-readable API carries it yet, so read `S/overview` (if it
 * ever sends `timezone`) and, for setup admins, `G/setup`; members fall back to
 * UTC. When `GET /api/me/guilds` carries it (bead travian-drama-discord-bot-9w8.9),
 * read `guild.timezone` only.
 */
export function useServerTimezone(scope: ScopeValue | null): string | undefined {
  const fromGuild = scope && "timezone" in scope.guild ? (scope.guild as { timezone?: string | null }).timezone : undefined;
  const g = scope?.guild.id ?? "";
  const canSetup = Boolean(scope?.hints?.isConfigAdmin && scope.hints.canSetup);
  const overview = useQuery({ ...overviewQuery(g, scope?.confed ?? ""), enabled: Boolean(scope) && !fromGuild });
  const setup = useQuery({ ...setupQuery(g), enabled: Boolean(scope) && !fromGuild && canSetup });
  return fromGuild ?? overview.data?.timezone ?? setup.data?.serverTimezone ?? undefined;
}
