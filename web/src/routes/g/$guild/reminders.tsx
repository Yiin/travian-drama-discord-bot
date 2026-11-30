import { createFileRoute } from "@tanstack/react-router";
import { PageStub } from "@/components/page-stub";

// shortcut: placeholder until the page lane fills this file.
export const Route = createFileRoute("/g/$guild/reminders")({
  component: () => <PageStub page="reminders" description="Messages the bot posts on a schedule." />,
});
