import { createFileRoute } from "@tanstack/react-router";
import { validateStatsSearch } from "@/pages/stats/search";
import { StatsPage } from "@/pages/stats/stats-page";

/** Stats (design "UX outline"): leaderboard, one member, villages and players, each view a link. */
export const Route = createFileRoute("/g/$guild/$confed/stats")({
  validateSearch: validateStatsSearch,
  component: () => <StatsPage search={Route.useSearch()} />,
});
