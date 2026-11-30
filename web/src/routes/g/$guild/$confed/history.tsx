import { createFileRoute } from "@tanstack/react-router";
import { PageStub } from "@/components/page-stub";

// shortcut: placeholder until the page lane fills this file.
export const Route = createFileRoute("/g/$guild/$confed/history")({
  component: () => <PageStub page="history" description="The last 50 actions. Undo the ones you may undo." />,
});
