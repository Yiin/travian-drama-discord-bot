import { createFileRoute } from "@tanstack/react-router";
import { validateNewRequest } from "@/lib/pages";
import { PushPage } from "@/pages/push/push-page";

export const Route = createFileRoute("/g/$guild/$confed/push")({
  validateSearch: validateNewRequest,
  component: PageRoute,
});

function PageRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return <PushPage openNew={search.new} onNewHandled={() => void navigate({ search: {}, replace: true })} />;
}
