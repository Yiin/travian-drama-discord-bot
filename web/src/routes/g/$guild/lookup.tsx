import { createFileRoute } from "@tanstack/react-router";
import { PageStub } from "@/components/page-stub";

// shortcut: placeholder until the page lane fills this file.
export const Route = createFileRoute("/g/$guild/lookup")({
  component: () => <PageStub page="lookup" description="Find a village by coordinates or a player by name." />,
});
