import { createFileRoute } from "@tanstack/react-router";
import { PageStub } from "@/components/page-stub";

// shortcut: placeholder until the page lane fills this file.
export const Route = createFileRoute("/g/$guild/$confed/stats")({
  component: () => <PageStub page="stats" description="Who sent the most defense, and when." />,
});
