import type { ScopeValue } from "./scope";

/** The server's time zone (`/setup timezone`), or undefined when none is set, so times fall back to the viewer's zone. */
export function useServerTimezone(scope: ScopeValue | null): string | undefined {
  return scope?.guild.timezone ?? undefined;
}
