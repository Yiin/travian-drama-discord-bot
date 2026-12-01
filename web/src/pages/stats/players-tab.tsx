import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Search, Users, X } from "lucide-react";
import { DataTable } from "@/components/data-table";
import { MemberName } from "@/components/member-name";
import { StatTile } from "@/components/stat-tile";
import { EmptyState, ErrorState } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { VillageChip } from "@/components/village-chip";
import { formatCoords, formatTroops } from "@/lib/format";
import type { ScopeValue } from "@/lib/scope";
import { accountsQuery, type Accounts } from "../accounts/api";
import { lookupQuery } from "../lookup/api";
import { playerStatsQuery, type PlayerStats } from "./api";

type AccountRow = Accounts["players"][number];
type VillageRow = PlayerStats["villages"][number];

/** `/stats players` (linked accounts) and `/stats player` (defense one game player received). */
export function PlayersTab({ scope, pastWorld, player, onPlayer }: { scope: ScopeValue; pastWorld?: boolean; player?: string; onPlayer: (name?: string) => void }) {
  const accounts = useQuery(accountsQuery(scope.guild.id));
  return (
    <div className="grid gap-4">
      {pastWorld ? <p className="text-sm text-muted-foreground">Player stats come from the current map, so this tab shows the current world only.</p> : null}
      <PlayerSearch scope={scope} onPlayer={onPlayer} />
      {player ? <PlayerDetail scope={scope} name={player} onClose={() => onPlayer(undefined)} /> : null}
      {accounts.error ? (
        <ErrorState error={accounts.error} onRetry={() => void accounts.refetch()} />
      ) : !accounts.data ? (
        <Skeleton className="h-64" />
      ) : accounts.data.players.length === 0 ? (
        <EmptyState icon={Users} title="No linked accounts yet">
          Members link their game account on the Accounts page or with the account link command.
        </EmptyState>
      ) : (
        <>
          <h2 className="text-[15px] font-semibold">Linked accounts</h2>
          <DataTable
            data={accounts.data.players}
            columns={accountColumns(accounts.data.users)}
            getRowId={(p) => p.name}
            filterPlaceholder="Filter accounts"
            onRowClick={(p) => onPlayer(p.name)}
          />
        </>
      )}
    </div>
  );
}

const names = (ids: string[], users: Accounts["users"]) => ids.map((id) => users[id]?.displayName ?? "Former member").join(", ");

const accountColumns = (users: Accounts["users"]): ColumnDef<AccountRow, any>[] => [
  { accessorKey: "name", header: "Account", cell: ({ getValue }) => <span className="font-medium">{getValue()}</span> },
  {
    id: "owners",
    header: "Members",
    accessorFn: (p) => names(p.owners, users),
    cell: ({ row }) => (
      <span className="flex flex-wrap gap-x-3 gap-y-1">
        {row.original.owners.map((id) => (
          <MemberName key={id} member={users[id]} />
        ))}
      </span>
    ),
  },
  {
    id: "sitters",
    header: "Sitters",
    accessorFn: (p) => names(p.sitters, users),
    cell: ({ getValue }) => getValue() || <span className="text-muted-foreground">None</span>,
  },
];

/** Player name box with suggestions from the map data, as the command's autocomplete. */
function PlayerSearch({ scope, onPlayer }: { scope: ScopeValue; onPlayer: (name: string) => void }) {
  const [q, setQ] = useState("");
  const trimmed = q.trim();
  const { data } = useQuery({ ...lookupQuery(scope.guild.id, trimmed.length >= 2 ? trimmed : "") });
  const suggestions = data?.kind === "players" ? data.players.slice(0, 8) : [];
  return (
    <form
      className="grid gap-2 sm:max-w-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (trimmed) onPlayer(trimmed);
      }}
    >
      <div className="flex gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Game player name" aria-label="Game player name" list="stats-player-names" autoComplete="off" />
        <Button type="submit" variant="secondary" disabled={!trimmed}>
          <Search /> Show
        </Button>
      </div>
      <datalist id="stats-player-names">
        {suggestions.map((p) => (
          <option key={p.playerId} value={p.playerName}>
            {p.allianceName ? `${p.allianceName} · ` : ""}
            {formatTroops(p.totalPopulation)} pop
          </option>
        ))}
      </datalist>
    </form>
  );
}

function PlayerDetail({ scope, name, onClose }: { scope: ScopeValue; name: string; onClose: () => void }) {
  const { data, error, refetch } = useQuery(playerStatsQuery(scope.guild.id, scope.confed, name));
  return (
    <Card>
      <CardHeader className="justify-between">
        <CardTitle className="truncate">
          {data ? data.player.playerName : name}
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
          <Skeleton className="h-32" />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatTile label="Defense received" value={formatTroops(data.totalCollected)} className="shadow-none" />
              <StatTile label="Population" value={formatTroops(data.player.totalPopulation)} className="shadow-none" />
              <StatTile label="Villages" value={formatTroops(data.player.villageCount)} className="shadow-none" />
              <StatTile label="Tribe" value={data.player.tribe ?? "Unknown"} className="shadow-none" />
            </div>
            <DataTable data={data.villages} columns={PLAYER_VILLAGE_COLUMNS} getRowId={(v) => String(v.villageId)} initialSort={[{ id: "collected", desc: true }]} />
          </>
        )}
      </CardContent>
    </Card>
  );
}

const PLAYER_VILLAGE_COLUMNS: ColumnDef<VillageRow, any>[] = [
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
  { accessorKey: "population", header: "Population", meta: { numeric: true }, cell: ({ getValue }) => formatTroops(getValue()) },
  { accessorKey: "contributorCount", header: "Senders", meta: { numeric: true } },
  { id: "collected", accessorKey: "collected", header: "Defense received", meta: { numeric: true }, cell: ({ getValue }) => formatTroops(getValue()) },
];
