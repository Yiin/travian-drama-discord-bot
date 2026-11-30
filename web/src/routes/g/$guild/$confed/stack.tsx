import { createFileRoute } from "@tanstack/react-router";
import { PageStub } from "@/components/page-stub";
import { validateNewRequest } from "@/lib/pages";

// shortcut: placeholder until the page lane fills this file.
export const Route = createFileRoute("/g/$guild/$confed/stack")({
  validateSearch: validateNewRequest,
  component: () => <PageStub page="stack" description="The long-term stacking queue, in order." />,
});
