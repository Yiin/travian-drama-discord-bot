import { createFileRoute, Link, notFound, Outlet, useParams } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ServerOff } from "lucide-react";
import { GuildShell, SiteShell } from "@/components/app-shell";
import { LinkAccountDialog } from "@/components/link-account-dialog";
import { EmptyState } from "@/components/states";
import { Button } from "@/components/ui/button";
import { requireSession } from "@/lib/auth";
import { useLiveEvents } from "@/lib/live";
import { guildsQuery, hintsQuery } from "@/lib/queries";
import { lastConfed, ScopeContext } from "@/lib/scope";

/** Every page inside a server: checks the viewer shares it, opens the live stream, draws the shell. */
export const Route = createFileRoute("/g/$guild")({
  beforeLoad: async ({ context, location, params }) => {
    await requireSession(context.queryClient, location.href);
    const guilds = await context.queryClient.ensureQueryData(guildsQuery);
    const guild = guilds.find((g) => g.id === params.guild);
    if (!guild) throw notFound();
    return { guild };
  },
  component: GuildLayout,
  notFoundComponent: GuildNotFound,
});

function GuildLayout() {
  const { guild: guildId } = Route.useParams();
  const { confed: urlConfed } = useParams({ strict: false });
  const fallback = Route.useRouteContext({ select: (c) => c.guild });
  // The live list, so a rename or a new confed shows without a reload.
  const { data: guilds } = useQuery(guildsQuery);
  const guild = guilds?.find((g) => g.id === guildId) ?? fallback;
  const confed = urlConfed ?? lastConfed(guild);
  const { data: hints } = useQuery(hintsQuery(guild.id, confed));
  const client = useQueryClient();
  useLiveEvents(client, guild.id);

  return (
    <ScopeContext.Provider value={{ guild, confed, hints }}>
      <GuildShell>
        <Outlet />
      </GuildShell>
      <LinkAccountDialog />
    </ScopeContext.Provider>
  );
}

function GuildNotFound() {
  return (
    <SiteShell>
      <EmptyState icon={ServerOff} title="Server not found" className="mt-8">
        <p>The Drama bot is not in this server, or you are not a member of it.</p>
        <Button asChild variant="primary" size="sm" className="mt-4">
          <Link to="/servers" search={{ all: true }}>
            See your servers
          </Link>
        </Button>
      </EmptyState>
    </SiteShell>
  );
}
