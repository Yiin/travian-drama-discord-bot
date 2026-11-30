import { useCallback, useSyncExternalStore } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { DiscordText } from "@/components/discord-text";
import { ApiError, apiSend, guildPath, scopePath, type ActionEnvelope } from "./api";
import { useScope, type ScopeValue } from "./scope";

/** Opens the Link account dialog from anywhere (an error's fix button, the home card). */
let linkOpen = false;
const linkListeners = new Set<() => void>();
export function setLinkAccountOpen(open: boolean) {
  linkOpen = open;
  for (const l of linkListeners) l();
}
export function useLinkAccountOpen(): boolean {
  return useSyncExternalStore(
    (l) => {
      linkListeners.add(l);
      return () => linkListeners.delete(l);
    },
    () => linkOpen,
  );
}

const SUCCESS_MS = 8_000;
const ERROR_MS = 10_000;

function refetchGuild(client: QueryClient, guildId: string) {
  // The SSE stream refetches too; this covers a stream that is down.
  void client.invalidateQueries({ predicate: (q) => q.queryKey.includes(guildId) });
}

interface Deps {
  scope: ScopeValue | null;
  client: QueryClient;
  goSetup: () => void;
}

/** Shows an action result as a toast: confirmation with Undo, or the error with its fix as a button. */
export function showResult(result: ActionEnvelope, deps: Deps) {
  const { scope } = deps;
  if (result.ok) {
    if (scope) refetchGuild(deps.client, scope.guild.id);
    const undoable = result.actionId !== undefined && scope;
    toast.success(<DiscordText text={result.confirm.replace(/^✅\s*/, "")} mentions={result.mentions} />, {
      duration: SUCCESS_MS,
      action: undoable
        ? {
            label: "Undo",
            onClick: () => void runAction(() => apiSend("POST", `${scopePath(scope.guild.id, scope.confed)}/history/${result.actionId}/undo`), deps),
          }
        : undefined,
    });
    return;
  }
  const fix =
    result.fix === "link-account"
      ? { label: "Link account", onClick: () => setLinkAccountOpen(true) }
      : result.fix === "open-setup"
        ? { label: "Open setup", onClick: deps.goSetup }
        : result.fix === "ping-admin" && scope
          ? { label: "Ping an admin", onClick: () => void runAction(() => apiSend("POST", `${guildPath(scope.guild.id)}/setup/ping-admin`), deps) }
          : undefined;
  toast.error(<DiscordText text={result.error.replace(/^⚠️\s*/, "")} mentions={result.mentions} />, { duration: ERROR_MS, action: fix });
}

async function runAction(run: () => Promise<ActionEnvelope>, deps: Deps): Promise<ActionEnvelope | null> {
  try {
    const result = await run();
    showResult(result, deps);
    return result;
  } catch (error) {
    const text = error instanceof ApiError ? error.message : "⚠️ **Could not reach the server.** Check your connection and try again.";
    toast.error(<DiscordText text={text.replace(/^⚠️\s*/, "")} />, { duration: ERROR_MS });
    return null;
  }
}

/**
 * Runs a mutation and reports it the design's way: every result is a toast,
 * success with Undo when it has an `actionId`, failure with its fix button.
 * Returns the envelope (or null when the request failed) so forms can close or stay.
 */
export function useAction() {
  const scope = useScope();
  const client = useQueryClient();
  const navigate = useNavigate();
  return useCallback(
    (run: () => Promise<ActionEnvelope>) =>
      runAction(run, {
        scope,
        client,
        goSetup: () => scope && void navigate({ to: "/g/$guild/setup", params: { guild: scope.guild.id } }),
      }),
    [scope, client, navigate],
  );
}
