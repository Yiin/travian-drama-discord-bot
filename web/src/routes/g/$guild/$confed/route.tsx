import { useEffect } from "react";
import { createFileRoute, notFound, Outlet } from "@tanstack/react-router";
import { PageHeader } from "@/components/page-header";
import { RouteError } from "@/components/route-states";
import { EmptyState } from "@/components/states";
import { rememberConfed } from "@/lib/scope";
import { Compass } from "lucide-react";

/** Pages for one confed. A confed the viewer cannot see is a 404, same as the API. */
export const Route = createFileRoute("/g/$guild/$confed")({
  beforeLoad: ({ context, params }) => {
    if (!context.guild.confeds.some((c) => c.id === params.confed)) throw notFound();
  },
  component: ConfedLayout,
  // Inside the guild shell, so a broken page keeps the nav.
  errorComponent: RouteError,
  notFoundComponent: ConfedNotFound,
});

function ConfedLayout() {
  const { guild, confed } = Route.useParams();
  useEffect(() => rememberConfed(guild, confed), [guild, confed]);
  return <Outlet />;
}

function ConfedNotFound() {
  return (
    <>
      <PageHeader title="Confed not found" />
      <EmptyState icon={Compass} title="This confed does not exist here">
        It may have been removed, or it sits in a category you cannot see. Pick another confed from the switcher at the top.
      </EmptyState>
    </>
  );
}
