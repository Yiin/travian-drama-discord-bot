import { createFileRoute } from "@tanstack/react-router";
import { AccountsPage } from "@/pages/accounts/accounts-page";

/** Accounts (design "UX outline"): linked game accounts, sitters and who is not playing. */
export const Route = createFileRoute("/g/$guild/accounts")({
  component: AccountsPage,
});
