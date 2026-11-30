import { createFileRoute } from "@tanstack/react-router";
import { validateNewRequest } from "@/lib/pages";
import { StackPage } from "@/pages/stack/stack-page";

export const Route = createFileRoute("/g/$guild/$confed/stack")({
  validateSearch: validateNewRequest,
  component: StackRoute,
});

function StackRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return <StackPage openNew={search.new} onNewHandled={() => void navigate({ search: {}, replace: true })} />;
}
