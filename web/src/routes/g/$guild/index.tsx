import { createFileRoute, redirect } from "@tanstack/react-router";
import { lastConfed } from "@/lib/scope";

/** `/g/:guild` opens the confed the viewer used last. */
export const Route = createFileRoute("/g/$guild/")({
  beforeLoad: ({ context, params }) => {
    throw redirect({ to: "/g/$guild/$confed", params: { guild: params.guild, confed: lastConfed(context.guild) }, replace: true });
  },
});
