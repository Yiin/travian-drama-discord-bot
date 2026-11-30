import { redirect } from "@tanstack/react-router";
import type { QueryClient } from "@tanstack/react-query";
import { sessionQuery } from "./queries";

/** `beforeLoad` guard: signed-out visitors go to the sign-in page, which brings them back. */
export async function requireSession(queryClient: QueryClient, href: string) {
  const user = await queryClient.ensureQueryData(sessionQuery);
  if (!user) throw redirect({ to: "/", search: { next: href } });
  return user;
}

/** Only same-site paths are allowed as a return address. Browsers read `/\\host` as `//host`. */
export function safeNext(next: unknown): string | undefined {
  return typeof next === "string" && next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : undefined;
}
