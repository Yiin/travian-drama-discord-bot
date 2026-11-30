import { createFileRoute } from "@tanstack/react-router";
import { PageStub } from "@/components/page-stub";
import { validateNewRequest } from "@/lib/pages";

// shortcut: placeholder until the page lane fills this file.
export const Route = createFileRoute("/g/$guild/$confed/push")({
  validateSearch: validateNewRequest,
  component: () => <PageStub page="push" description="Resource pushes and who sent what." />,
});
