import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useQueries, useQuery } from "@tanstack/react-query";
import { ChevronRight, Crosshair, Layers, ServerOff, Shield, Truck } from "lucide-react";
import { SiteShell } from "@/components/app-shell";
import { PageHeader } from "@/components/page-header";
import { EmptyState, ErrorState } from "@/components/states";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import type { GuildSummary } from "@/lib/api";
import { requireSession } from "@/lib/auth";
import { guildsQuery, overviewQuery } from "@/lib/queries";

export const Route = createFileRoute("/servers")({
  validateSearch: (search: Record<string, unknown>): { all?: boolean } => ({ all: search.all === true || search.all === "true" || undefined }),
  beforeLoad: async ({ context, location, search }) => {
    await requireSession(context.queryClient, location.href);
    const guilds = await context.queryClient.ensureQueryData(guildsQuery).catch(() => null);
    // One server: go straight to it (design "UX outline"), unless the user asked for the list.
    if (guilds?.length === 1 && !search.all) throw redirect({ to: "/g/$guild", params: { guild: guilds[0].id } });
  },
  component: Servers,
});

function Servers() {
  const { data: guilds, error, refetch, isPending } = useQuery(guildsQuery);
  return (
    <SiteShell>
      <PageHeader title="Your servers" description="Servers you share with the Drama bot." />
      {isPending ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-36 rounded-lg" />
          ))}
        </div>
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : guilds.length === 0 ? (
        <EmptyState icon={ServerOff} title="No servers yet">
          You are not in any server that has the Drama bot. Ask your alliance for an invite, or add the bot to your own server.
        </EmptyState>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {guilds.map((guild) => (
            <li key={guild.id}>
              <ServerCard guild={guild} />
            </li>
          ))}
        </ul>
      )}
    </SiteShell>
  );
}

const COUNTS = [
  { key: "stack", label: "Stack", icon: Layers },
  { key: "defCalls", label: "Def", icon: Shield },
  { key: "pushes", label: "Push", icon: Truck },
  { key: "scouts", label: "Scout", icon: Crosshair },
] as const;

function ServerCard({ guild }: { guild: GuildSummary }) {
  const overviews = useQueries({ queries: guild.confeds.map((c) => overviewQuery(guild.id, c.id)) });
  return (
    <Link
      to="/g/$guild"
      params={{ guild: guild.id }}
      className="group grid gap-4 rounded-lg border bg-card p-4 shadow-card transition-[border-color,transform] duration-150 active:scale-[0.99] [@media(hover:hover)]:hover:border-ring/50"
    >
      <div className="flex items-center gap-3">
        <Avatar src={guild.iconUrl} name={guild.name} square className="size-11 rounded-xl text-sm" />
        <div className="grid min-w-0 flex-1 gap-1">
          <span className="truncate font-semibold">{guild.name}</span>
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {guild.setup.complete ? <Badge tone="done">Ready</Badge> : <Badge tone="open">Setup not finished</Badge>}
            {guild.roles.slice(0, 2).map((role) => (
              <span key={role.id} className="inline-flex max-w-32 items-center gap-1 truncate text-xs text-muted-foreground">
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: role.color === "#000000" ? "var(--muted-foreground)" : role.color }} />
                <span className="truncate">{role.name}</span>
              </span>
            ))}
          </div>
        </div>
        <ChevronRight className="size-5 text-muted-foreground transition-transform duration-150 [@media(hover:hover)]:group-hover:translate-x-0.5" />
      </div>
      <div className="grid gap-2">
        {guild.confeds.map((confed, i) => {
          const overview = overviews[i]?.data;
          return (
            <div key={confed.id} className="flex items-center gap-3 rounded-md bg-muted/50 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-medium">{guild.confeds.length > 1 ? confed.name : "Open now"}</span>
              {COUNTS.map(({ key, label, icon: Icon }) => (
                <span key={key} className="inline-flex items-center gap-1 text-muted-foreground tabular-nums" title={`${label}: open requests`}>
                  <Icon className="size-3.5" />
                  <span className={overview?.counts[key] ? "font-medium text-foreground" : undefined}>{overview ? overview.counts[key] : "–"}</span>
                  <span className="sr-only">{label}</span>
                </span>
              ))}
            </div>
          );
        })}
      </div>
    </Link>
  );
}
