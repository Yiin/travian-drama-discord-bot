import { createFileRoute } from "@tanstack/react-router";
import { validateNewRequest } from "@/lib/pages";
import { ScoutPage } from "@/pages/scout/scout-page";

export const Route = createFileRoute("/g/$guild/$confed/scout")({
  validateSearch: validateNewRequest,
  component: PageRoute,
});

function PageRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return <ScoutPage openNew={search.new} onNewHandled={() => void navigate({ search: {}, replace: true })} />;
}
