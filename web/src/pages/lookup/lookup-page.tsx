import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { ExternalLink, Loader2, MapPin, Search, TrendingDown, TrendingUp, UserRound, X } from "lucide-react";
import { DataTable } from "@/components/data-table";
import { DiscordText } from "@/components/discord-text";
import { PageHeader } from "@/components/page-header";
import { StatTile } from "@/components/stat-tile";
import { EmptyState, ErrorState } from "@/components/states";
import { TrendChart } from "@/components/trend-chart";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { VillageChip } from "@/components/village-chip";
import { ApiError } from "@/lib/api";
import { formatCoords, formatTroops } from "@/lib/format";
import { useScope, type ScopeValue } from "@/lib/scope";
import { cn } from "@/lib/utils";
import { dayFull, dayTick } from "../stats/leaderboard-tab";
import { lookupQuery, playerQuery, type FoundVillage, type PlayerDetail, type PlayerSearchRow } from "./api";

export interface LookupSearch {
  q?: string;
  player?: number;
  /** Set when the player came from a profile link on another game server. */
  server?: string;
}

export function validateLookupSearch(search: Record<string, unknown>): LookupSearch {
  const q = typeof search.q === "string" && search.q.trim() ? search.q.trim().slice(0, 200) : undefined;
  const player = Number(search.player);
  const server = typeof search.server === "string" && /^[a-z0-9.-]{1,64}$/i.test(search.server) ? search.server : undefined;
  return { q, player: Number.isInteger(player) && player > 0 ? player : undefined, server };
}

/** Lookup (`/lookup`): one box for coordinates, a player name or a profile link; results as you type. */
export function LookupPage({ search }: { search: LookupSearch }) {
  const scope = useScope()!;
  const navigate = useNavigate();
  const [text, setText] = useState(search.q ?? "");
  // Results follow the box after a short pause; the URL keeps the last query so it can be shared.
  useEffect(() => {
    const t = setTimeout(() => {
      const q = text.trim() || undefined;
      if (q !== search.q) void navigate({ to: ".", search: { q, player: undefined, server: undefined }, replace: true });
    }, 250);
    return () => clearTimeout(t);
  }, [text, search.q, navigate]);

  const q = search.q ?? "";
  const result = useQuery(lookupQuery(scope.guild.id, q));
  const openPlayer = (p: PlayerSearchRow, server?: string) => void navigate({ to: ".", search: { q: search.q, player: p.playerId, server } });

  return (
    <>
      <PageHeader title="Lookup" description="Find a village by coordinates, or a player by name or profile link." />
      <div className="relative mb-5 sm:max-w-lg">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="12|-34, a player name, or a profile link"
          aria-label="Coordinates, player name or profile link"
          className="h-11 pr-10 pl-9 text-base sm:text-sm"
          autoFocus
          autoComplete="off"
          spellCheck={false}
        />
        {result.isFetching ? (
          <Loader2 className="absolute top-1/2 right-3 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
        ) : text ? (
          <button type="button" aria-label="Clear" onClick={() => setText("")} className="absolute top-1/2 right-2 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded text-muted-foreground [@media(hover:hover)]:hover:text-foreground">
            <X className="size-4" />
          </button>
        ) : null}
      </div>
      {search.player ? <PlayerCard scope={scope} id={search.player} server={search.server} onClose={() => void navigate({ to: ".", search: { q: search.q } })} /> : null}
      <div className={cn(search.player && "mt-6")}>
        {!q ? (
          <EmptyState icon={Search} title="Type to search">
            Coordinates like <span className="font-mono">12|-34</span> show the village. A name shows matching players.
          </EmptyState>
        ) : result.error ? (
          <ErrorState error={result.error} onRetry={() => void result.refetch()} />
        ) : !result.data ? (
          <Skeleton className="h-40" />
        ) : result.data.kind === "not-configured" ? (
          <ErrorState error={new ApiError(400, result.data.error)} />
        ) : result.data.kind === "village" ? (
          result.data.village ? (
            <VillageCard village={result.data.village} onPlayer={(id) => void navigate({ to: ".", search: { q: search.q, player: id } })} />
          ) : (
            <EmptyState icon={MapPin} title={`No village at ${formatCoords(result.data.coords.x, result.data.coords.y)}`}>
              The tile is empty or an oasis in today's map data.
            </EmptyState>
          )
        ) : result.data.kind === "players" ? (
          <PlayerResults players={result.data.players} active={search.player} serverKey={result.data.serverKey} onOpen={openPlayer} />
        ) : null}
      </div>
    </>
  );
}

function VillageCard({ village: v, onPlayer }: { village: FoundVillage; onPlayer: (playerId: number) => void }) {
  return (
    <Card className="max-w-2xl">
      <CardHeader className="flex-wrap justify-between">
        <CardTitle className="min-w-0">
          <VillageChip village={{ x: v.x, y: v.y, name: v.villageName, player: v.playerName, alliance: v.allianceName ?? undefined, population: v.population, rallyUrl: v.rallyUrl, mapUrl: v.mapUrl }} />
        </CardTitle>
        <div className="flex gap-2">
          <Button asChild size="sm" variant="primary">
            <a href={v.rallyUrl} target="_blank" rel="noreferrer">
              <ExternalLink /> Send troops
            </a>
          </Button>
          <Button asChild size="sm" variant="ghost">
            <a href={v.mapUrl} target="_blank" rel="noreferrer">
              <MapPin /> Map
            </a>
          </Button>
        </div>
      </CardHeader>
      <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <button type="button" onClick={() => onPlayer(v.playerId)} className="text-left">
          <StatTile label="Owner" value={<span className="text-primary-text underline-offset-2 hover:underline">{v.playerName}</span>} className="h-full shadow-none" />
        </button>
        <StatTile label="Alliance" value={v.allianceName ?? "None"} className="shadow-none" />
        <StatTile label="Population" value={formatTroops(v.population)} className="shadow-none" />
        <StatTile label="Tribe" value={v.tribe ?? "Unknown"} className="shadow-none" />
      </CardContent>
    </Card>
  );
}

function PlayerResults({
  players,
  active,
  serverKey,
  onOpen,
}: {
  players: PlayerSearchRow[];
  active?: number;
  serverKey: string | null;
  onOpen: (p: PlayerSearchRow, server?: string) => void;
}) {
  if (players.length === 0) return <EmptyState icon={UserRound} title="No player by that name" />;
  return (
    <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
      {players.map((p) => (
        <li key={p.playerId}>
          <button
            type="button"
            onClick={() => onOpen(p, serverKey ?? undefined)}
            aria-current={active === p.playerId || undefined}
            className="grid w-full gap-1 rounded-lg border bg-card p-3 text-left shadow-card transition-colors aria-[current]:border-primary [@media(hover:hover)]:hover:bg-accent/50"
          >
            <span className="flex items-baseline justify-between gap-2">
              <span className="truncate font-medium">{p.playerName}</span>
              <span className="shrink-0 text-sm tabular-nums">{formatTroops(p.totalPopulation)} pop</span>
            </span>
            <span className="truncate text-xs text-muted-foreground">
              {p.allianceName || "No alliance"} · {p.villageCount} {p.villageCount === 1 ? "village" : "villages"}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

type VillageRow = PlayerDetail["villages"][number];

const VILLAGE_COLUMNS: ColumnDef<VillageRow, any>[] = [
  {
    id: "village",
    header: "Village",
    accessorFn: (v) => `${formatCoords(v.x, v.y)} ${v.villageName}`,
    enableSorting: false,
    cell: ({ row }) => {
      const v = row.original;
      return <VillageChip village={{ x: v.x, y: v.y, name: v.villageName, population: v.population, rallyUrl: v.rallyUrl, mapUrl: v.mapUrl }} />;
    },
  },
  { id: "population", accessorKey: "population", header: "Population", meta: { numeric: true }, cell: ({ getValue }) => formatTroops(getValue()) },
  {
    id: "send",
    header: "",
    enableSorting: false,
    meta: { className: "w-28 text-right", hideOnCard: true },
    cell: ({ row }) => (
      <Button asChild size="sm" variant="ghost">
        <a href={row.original.rallyUrl} target="_blank" rel="noreferrer">
          <ExternalLink /> Send
        </a>
      </Button>
    ),
  },
];

function PlayerCard({ scope, id, server, onClose }: { scope: ScopeValue; id: number; server?: string; onClose: () => void }) {
  const { data, error, refetch } = useQuery(playerQuery(scope.guild.id, id, server));
  const points = data
    ? [...data.history].map((h) => ({ at: Date.parse(`${h.date}T00:00:00Z`), value: h.population })).sort((a, b) => a.at - b.at)
    : [];
  const change = data?.trend.totalChange ?? 0;
  return (
    <Card>
      <CardHeader className="justify-between">
        <CardTitle className="truncate">
          {data ? data.player.playerName : "Player"}
          {data?.player.allianceName ? <span className="font-normal text-muted-foreground"> · {data.player.allianceName}</span> : null}
        </CardTitle>
        <Button size="icon-sm" variant="ghost" aria-label="Close player" onClick={onClose}>
          <X />
        </Button>
      </CardHeader>
      <CardContent className="grid gap-4">
        {error ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : !data ? (
          <Skeleton className="h-48" />
        ) : (
          <>
            {server ? <DiscordText text={`Game server \`${data.serverKey}\`, from the profile link.`} className="text-sm text-muted-foreground" /> : null}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatTile label="Population" value={formatTroops(data.player.totalPopulation)} className="shadow-none" />
              <StatTile label="Villages" value={formatTroops(data.player.villageCount)} className="shadow-none" />
              <StatTile label="Tribe" value={data.player.tribe ?? "Unknown"} className="shadow-none" />
              <StatTile
                label={points.length > 1 ? `Change in ${points.length} days` : "Change"}
                value={
                  <span className={cn("inline-flex items-center gap-1", change > 0 && "text-success", change < 0 && "text-danger")}>
                    {change > 0 ? <TrendingUp className="size-4" /> : change < 0 ? <TrendingDown className="size-4" /> : null}
                    {change > 0 ? "+" : ""}
                    {formatTroops(change)}
                  </span>
                }
                className="shadow-none"
              />
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="grid content-start gap-2">
                <h3 className="text-sm font-medium">Population, last {points.length} days</h3>
                {points.length >= 2 ? (
                  <TrendChart points={points} label="Population" formatValue={formatTroops} formatTick={dayTick} formatAt={dayFull} height={200} />
                ) : (
                  <p className="text-sm text-muted-foreground">The bot records population once a day. The chart shows after two days of data.</p>
                )}
              </div>
              <DataTable data={data.villages} columns={VILLAGE_COLUMNS} getRowId={(v) => String(v.villageId)} initialSort={[{ id: "population", desc: true }]} />
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
