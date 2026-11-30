import { createFileRoute } from "@tanstack/react-router";
import { PageStub } from "@/components/page-stub";

// shortcut: placeholder until the page lane fills this file.
export const Route = createFileRoute("/g/$guild/setup")({
  component: () => <PageStub page="setup" description="Game server, channels, confeds and permissions." />,
});
