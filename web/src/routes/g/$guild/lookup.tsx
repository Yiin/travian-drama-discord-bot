import { createFileRoute } from "@tanstack/react-router";
import { LookupPage, validateLookupSearch } from "@/pages/lookup/lookup-page";

/** Lookup (design "UX outline"): villages and players from the daily map data. */
export const Route = createFileRoute("/g/$guild/lookup")({
  validateSearch: validateLookupSearch,
  component: () => <LookupPage search={Route.useSearch()} />,
});
