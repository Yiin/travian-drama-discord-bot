import { createFileRoute } from "@tanstack/react-router";
import { PageStub } from "@/components/page-stub";
import { validateNewRequest } from "@/lib/pages";

// shortcut: placeholder until the page lane fills this file.
export const Route = createFileRoute("/g/$guild/$confed/scout")({
  validateSearch: validateNewRequest,
  component: () => <PageStub page="scout" description="Scout requests, who is going, and the reports." />,
});
