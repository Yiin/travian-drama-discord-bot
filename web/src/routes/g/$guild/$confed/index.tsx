import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Crosshair, Layers, Link2, Settings, Shield, Truck, Undo2, UserRound, Users, Megaphone, type LucideIcon } from "lucide-react";
import { DiscordText } from "@/components/discord-text";
import { PageHeader } from "@/components/page-header";
import { PageLink } from "@/components/page-link";
import { ErrorState } from "@/components/states";
import { Countdown, TimeDisplay } from "@/components/time-display";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { VillageChip } from "@/components/village-chip";
import { setLinkAccountOpen, useAction } from "@/lib/actions";
import { apiSend, guildPath, scopePath } from "@/lib/api";
import { formatResources, formatTroops } from "@/lib/format";
import { villageInfo, type Overview } from "@/lib/overview";
import type { Page } from "@/lib/pages";
import { overviewQuery } from "@/lib/queries";
import { fromUnix } from "@/lib/requests";
import { useScope, type ScopeValue } from "@/lib/scope";
import { formatRelative, useNow } from "@/lib/time";
import { cn } from "@/lib/utils";

/** Server home (design "UX outline"): what needs the viewer now, most urgent first. */
export const Route = createFileRoute("/g/$guild/$confed/")({
  component: ServerHome,
});

const URGENT_MS = 10 * 60_000;

function ServerHome() {
  const scope = useScope()!;
  const { data, error, refetch, isPending } = useQuery(overviewQuery(scope.guild.id, scope.confed));
  const confed = scope.guild.confeds.find((c) => c.id === scope.confed);
  const title = scope.guild.confeds.length > 1 ? (confed?.name ?? scope.guild.name) : scope.guild.name;

  return (
    <>
      <PageHeader title={title} description="What needs you right now." actions={scope.hints?.canRequest ? <QuickActions scope={scope} /> : null} />
      {scope.guild.setup.complete ? null : <SetupBanner scope={scope} />}
      {error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <HomeSkeleton />
      ) : (
        <HomeGrid data={data} />
      )}
    </>
  );
}

const QUICK: { page: "stack" | "def-calls" | "push" | "scout"; label: string; icon: LucideIcon }[] = [
  { page: "def-calls", label: "Call def", icon: Shield },
  { page: "stack", label: "Request stack", icon: Layers },
  { page: "push", label: "Request push", icon: Truck },
  { page: "scout", label: "Request scout", icon: Crosshair },
];

/** One tap to each request form: the page opens its dialog on `?new=1`. */
function QuickActions({ scope }: { scope: ScopeValue }) {
  return (
    <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
      {QUICK.map(({ page, label, icon: Icon }, i) => (
        <Button key={page} asChild size="sm" variant={i === 0 ? "primary" : "secondary"} className="h-9 sm:h-8">
          <Link to={`/g/$guild/$confed/${page}`} params={{ guild: scope.guild.id, confed: scope.confed }} search={{ new: true }}>
            <Icon /> {label}
          </Link>
        </Button>
      ))}
    </div>
  );
}

function SetupBanner({ scope }: { scope: ScopeValue }) {
  const run = useAction();
  const admin = scope.hints?.canSetup ?? false;
  return (
    <div role="status" className="mb-5 flex flex-wrap items-center gap-3 rounded-lg border border-primary/30 bg-gold-soft/60 px-4 py-3 text-sm">
      <Settings className="size-4 shrink-0 text-primary-text" />
      <p className="min-w-0 flex-1">
        <span className="font-medium">Setup is not finished.</span>{" "}
        <span className="text-muted-foreground">{admin ? "Pick the game server and channels so requests can go out." : "An admin needs to pick the game server and channels first."}</span>
      </p>
      {admin ? (
        <Button asChild size="sm" variant="primary">
          <Link to="/g/$guild/setup" params={{ guild: scope.guild.id }}>
            Open setup
          </Link>
        </Button>
      ) : scope.hints ? (
        <Button size="sm" onClick={() => void run(() => apiSend("POST", `${guildPath(scope.guild.id)}/setup/ping-admin`))}>
          <Megaphone /> Ask an admin
        </Button>
      ) : null}
    </div>
  );
}

function HomeGrid({ data }: { data: Overview }) {
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="grid min-w-0 gap-4">
        <DefCallsCard data={data} />
        <StackCard data={data} />
        <div className="grid gap-4 md:grid-cols-2">
          <PushesCard data={data} />
          <ScoutsCard data={data} />
        </div>
      </div>
      <div className="grid min-w-0 gap-4">
        <MyAccountCard data={data} />
        <ActivityCard data={data} />
      </div>
    </div>
  );
}

function HomeCard({
  page,
  title,
  icon: Icon,
  count,
  children,
  className,
}: {
  page: Page;
  title: string;
  icon: LucideIcon;
  count?: number;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Card className={className}>
      <CardHeader>
        <span className="inline-flex size-8 items-center justify-center rounded-md bg-muted text-muted-foreground">
          <Icon className="size-4" />
        </span>
        <CardTitle className="flex-1">{title}</CardTitle>
        {count ? <Badge tone="open">{count} open</Badge> : null}
        <PageLink
          page={page}
          className="-mr-1.5 inline-flex h-8 items-center gap-0.5 rounded-md px-1.5 text-[13px] font-medium text-muted-foreground transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [@media(hover:hover)]:hover:bg-accent [@media(hover:hover)]:hover:text-foreground"
        >
          View all <ChevronRight className="size-4" />
        </PageLink>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function Quiet({ children }: { children: React.ReactNode }) {
  return <p className="rounded-md bg-muted/50 px-3 py-4 text-center text-sm text-muted-foreground">{children}</p>;
}

function Amount({ sent, needed, format }: { sent: number; needed: number; format: (n: number) => string }) {
  return (
    <span className="min-w-[7.5rem] shrink-0 text-right text-xs whitespace-nowrap text-muted-foreground tabular-nums">
      <span className={cn("font-medium", sent >= needed ? "text-success" : "text-foreground")}>{format(sent)}</span> / {format(needed)}
    </span>
  );
}

function DefCallsCard({ data }: { data: Overview }) {
  const now = useNow();
  const calls = data.defCalls;
  return (
    <HomeCard page="def-calls" title="Def calls" icon={Shield} count={data.counts.defCalls}>
      {calls.length === 0 ? (
        <Quiet>No incoming attacks need defense.</Quiet>
      ) : (
        <ul className="grid gap-2">
          {calls.map((call) => {
            const landing = fromUnix(call.landingAt);
            const urgent = landing - now < URGENT_MS && landing > now;
            return (
              <li
                key={call.id}
                className={cn("grid gap-2 rounded-md border bg-background/40 p-3", urgent && "border-danger/40 bg-danger-soft/30")}
              >
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
                  <span className="font-mono text-xs text-muted-foreground">#{call.id}</span>
                  <VillageChip village={villageInfo(call)} className="min-w-0" />
                  <span className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
                    <TimeDisplay at={landing} timeZone={data.timezone ?? undefined} style="time" />
                    <Countdown at={landing} className="text-sm" />
                  </span>
                </div>
                {call.needed === null ? (
                  <p className="text-xs text-muted-foreground">
                    <span className="font-medium text-foreground tabular-nums">{formatTroops(call.sent)}</span> sent, no limit
                  </p>
                ) : (
                  <div className="flex items-center gap-3">
                    <Progress sent={call.sent} needed={call.needed} label={`Def call #${call.id} progress`} />
                    <Amount sent={call.sent} needed={call.needed} format={formatTroops} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </HomeCard>
  );
}

function StackCard({ data }: { data: Overview }) {
  const more = data.counts.stack - data.stack.length;
  return (
    <HomeCard page="stack" title="Stack queue" icon={Layers} count={data.counts.stack}>
      {data.stack.length === 0 ? (
        <Quiet>The stack queue is empty.</Quiet>
      ) : (
        <ol className="grid">
          {data.stack.map((request, i) => (
            <li key={request.id} className="grid grid-cols-[1.75rem_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0 sm:grid-cols-[1.75rem_minmax(0,1fr)_minmax(10rem,14rem)]">
              <span className="row-span-2 self-start pt-0.5 text-center font-mono text-sm font-semibold text-muted-foreground tabular-nums sm:row-span-1 sm:self-center sm:pt-0">
                {i + 1}
              </span>
              <div className="flex min-w-0 items-center gap-2">
                <VillageChip village={villageInfo(request)} className="min-w-0" />
                <span className="hidden font-mono text-xs text-muted-foreground sm:inline">#{request.id}</span>
              </div>
              <div className="flex items-center gap-3">
                <Progress sent={request.sent} needed={request.needed} label={`Stack request #${request.id} progress`} />
                <Amount sent={request.sent} needed={request.needed} format={formatTroops} />
              </div>
            </li>
          ))}
        </ol>
      )}
      {more > 0 ? <p className="mt-3 text-xs text-muted-foreground">and {more} more in the queue</p> : null}
    </HomeCard>
  );
}

function PushesCard({ data }: { data: Overview }) {
  return (
    <HomeCard page="push" title="Pushes" icon={Truck} count={data.counts.pushes}>
      {data.pushes.length === 0 ? (
        <Quiet>No active pushes.</Quiet>
      ) : (
        <ul className="grid gap-3">
          {data.pushes.map((push) => (
            <li key={push.id} className="grid gap-2">
              <VillageChip village={villageInfo(push)} className="justify-self-start" />
              <div className="flex items-center gap-3">
                <Progress sent={push.sent} needed={push.needed} label={`Push #${push.id} progress`} />
                <Amount sent={push.sent} needed={push.needed} format={formatResources} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </HomeCard>
  );
}

function ScoutsCard({ data }: { data: Overview }) {
  return (
    <HomeCard page="scout" title="Scouts" icon={Crosshair} count={data.counts.scouts}>
      {data.scouts.length === 0 ? (
        <Quiet>No open scout requests.</Quiet>
      ) : (
        <ul className="grid gap-3">
          {data.scouts.map((scout) => (
            <li key={scout.id} className="grid gap-1">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <VillageChip village={villageInfo(scout)} className="min-w-0" />
                {scout.going > 0 ? <Badge tone="info">{scout.going} going</Badge> : <Badge tone="open">Nobody yet</Badge>}
              </div>
              {scout.note ? <p className="truncate pl-1 text-xs text-muted-foreground">{scout.note}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </HomeCard>
  );
}

function MyAccountCard({ data }: { data: Overview }) {
  const account = data.myAccount;
  const sitters = account?.sitters.map((s) => s.account ?? data.mentions.users[s.userId] ?? "a member") ?? [];
  return (
    <HomeCard page="accounts" title="My account" icon={UserRound}>
      {account ? (
        <div className="grid gap-2">
          <div className="flex items-center gap-3">
            <Avatar name={account.name} className="size-10" />
            <div className="grid min-w-0">
              <span className="truncate font-semibold">{account.name}</span>
              <span className="text-xs text-muted-foreground">Linked</span>
            </div>
          </div>
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <Users className="size-4 shrink-0" />
            {sitters.length ? <span className="truncate">Sitters: {sitters.join(", ")}</span> : "No sitters"}
          </p>
        </div>
      ) : (
        <div className="grid gap-3">
          <p className="text-sm text-muted-foreground">Link your Travian account so what you send is credited to you.</p>
          <Button variant="primary" size="sm" className="justify-self-start" onClick={() => setLinkAccountOpen(true)}>
            <Link2 /> Link account
          </Button>
        </div>
      )}
    </HomeCard>
  );
}

function ActivityCard({ data }: { data: Overview }) {
  const scope = useScope()!;
  const run = useAction();
  const now = useNow();
  return (
    <HomeCard page="history" title="Activity" icon={Undo2}>
      {data.activity.length === 0 ? (
        <Quiet>Nothing has happened yet.</Quiet>
      ) : (
        <ul className="grid">
          {data.activity.map((row) => {
            const name = data.mentions.users[row.userId] ?? "Someone";
            const state = row.undone ? "undone" : row.expired ? "expired" : "done";
            return (
              <li key={row.id} className="flex gap-3 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0">
                <Avatar name={name} className="mt-0.5 size-7 text-[10px]" />
                <div className={cn("grid min-w-0 flex-1 gap-1", state !== "done" && "opacity-70")}>
                  <DiscordText text={row.description} mentions={data.mentions} className="text-sm" />
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span title={new Date(row.timestamp).toLocaleString()}>{formatRelative(row.timestamp, now)}</span>
                    {state === "undone" ? <Badge tone="closed">Undone</Badge> : null}
                    {state === "expired" ? <Badge tone="closed">Expired</Badge> : null}
                  </div>
                </div>
                {row.canUndo ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="-mr-2 self-start"
                    onClick={() => void run(() => apiSend("POST", `${scopePath(scope.guild.id, scope.confed)}/history/${row.id}/undo`))}
                  >
                    <Undo2 /> Undo
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </HomeCard>
  );
}

function HomeSkeleton() {
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]" aria-busy="true" aria-label="Loading">
      <div className="grid gap-4">
        <Skeleton className="h-44 rounded-lg" />
        <Skeleton className="h-64 rounded-lg" />
      </div>
      <div className="grid gap-4">
        <Skeleton className="h-32 rounded-lg" />
        <Skeleton className="h-72 rounded-lg" />
      </div>
    </div>
  );
}
