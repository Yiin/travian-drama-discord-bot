import { createFileRoute } from "@tanstack/react-router";
import { validateNewRequest } from "@/lib/pages";
import { DefCallsPage } from "@/pages/def-calls/def-calls-page";

export const Route = createFileRoute("/g/$guild/$confed/def-calls")({
  validateSearch: validateNewRequest,
  component: PageRoute,
});

function PageRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return <DefCallsPage openNew={search.new} onNewHandled={() => void navigate({ search: {}, replace: true })} />;
}
