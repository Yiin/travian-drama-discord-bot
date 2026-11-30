import { createFileRoute } from "@tanstack/react-router";
import { PageStub } from "@/components/page-stub";
import { validateNewRequest } from "@/lib/pages";

// shortcut: placeholder until the page lane fills this file.
export const Route = createFileRoute("/g/$guild/$confed/def-calls")({
  validateSearch: validateNewRequest,
  component: () => <PageStub page="def-calls" description="Incoming attacks that need defense, with landing times." />,
});
