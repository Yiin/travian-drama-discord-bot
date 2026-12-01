import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { MapPin, Search, X } from "lucide-react";
import { BarList } from "@/components/bar-list";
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
import { villagesQuery, villageStatsQuery, type VillageList } from "./api";
import { plural } from "./leaderboard-tab";
import { toVillage } from "./shared";

type Row = VillageList["villages"][number];

/** `/stats stacks` and `/stats village`: every defended village, and one village's contributors. */
export function VillagesTab({
  scope,
  world,
  village,
  onVillage,
  onMember,
}: {
  scope: ScopeValue;
  world?: string;
  village?: string;
  onVillage: (coords?: string) => void;
  onMember: (userId: string) => void;
}) {
  const list = useQuery(villagesQuery(scope.guild.id, scope.confed, world));
  const [coords, setCoords] = useState("");

  return (
    <div className="grid gap-4">
      <form
        className="flex gap-2 sm:max-w-sm"
        onSubmit={(e) => {
          e.preventDefault();
          if (coords.trim()) onVillage(coords.trim());
        }}
      >
        <Input value={coords} onChange={(e) => setCoords(e.target.value)} placeholder="Village coordinates, like 12|-34" aria-label="Village coordinates" autoComplete="off" />
        <Button type="submit" variant="secondary" disabled={!coords.trim()}>
          <Search /> Show
        </Button>
      </form>
      {village ? <VillageDetail scope={scope} world={world} coords={village} onClose={() => onVillage(undefined)} onMember={onMember} /> : null}
      {list.error ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : !list.data ? (
        <Skeleton className="h-64" />
      ) : list.data.villages.length === 0 ? (
        <EmptyState icon={MapPin} title="No village has received defense yet" />
      ) : (
        <DataTable
          data={list.data.villages}
          columns={COLUMNS}
          getRowId={(v) => `${v.x}|${v.y}`}
          filterPlaceholder="Filter by coordinates, village, owner or alliance"
          onRowClick={(v) => onVillage(`${v.x}|${v.y}`)}
          card={(row) => (
            <div className="grid gap-2 rounded-lg border bg-card p-3 text-sm shadow-card">
              <div className="flex items-center justify-between gap-2">
                <VillageChip village={toVillage(row.original)} />
                <span className="font-medium tabular-nums">{formatTroops(row.original.totalTroops)}</span>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="truncate">{[row.original.playerName, row.original.allianceName].filter(Boolean).join(" · ") || "Unknown owner"}</span>
                <button type="button" className="shrink-0 font-medium text-foreground underline-offset-2 hover:underline" onClick={() => onVillage(`${row.original.x}|${row.original.y}`)}>
                  {plural(row.original.contributorCount, "sender")}
                </button>
              </div>
            </div>
          )}
        />
      )}
    </div>
  );
}

const COLUMNS: ColumnDef<Row, any>[] = [
  { accessorKey: "rank", header: "#", meta: { numeric: true, className: "w-12" } },
  {
    id: "village",
    header: "Village",
    accessorFn: (v) => `${formatCoords(v.x, v.y)} ${v.villageName ?? ""}`,
    enableSorting: false,
    cell: ({ row }) => <VillageChip village={toVillage(row.original)} />,
  },
  { id: "owner", header: "Owner", accessorFn: (v) => v.playerName ?? "", cell: ({ row }) => row.original.playerName ?? <span className="text-muted-foreground">Unknown</span> },
  { id: "alliance", header: "Alliance", accessorFn: (v) => v.allianceName ?? "", cell: ({ getValue }) => getValue() || <span className="text-muted-foreground">None</span> },
  { accessorKey: "contributorCount", header: "Senders", meta: { numeric: true } },
  { accessorKey: "totalTroops", header: "Troops", meta: { numeric: true }, cell: ({ getValue }) => formatTroops(getValue()) },
];

function VillageDetail({
  scope,
  world,
  coords,
  onClose,
  onMember,
}: {
  scope: ScopeValue;
  world?: string;
  coords: string;
  onClose: () => void;
  onMember: (userId: string) => void;
}) {
  const { data, error, refetch } = useQuery(villageStatsQuery(scope.guild.id, scope.confed, coords, world));
  return (
    <Card>
      <CardHeader className="justify-between">
        <CardTitle className="flex min-w-0 items-center gap-2">{data ? <VillageChip village={toVillage(data)} /> : `Village ${coords}`}</CardTitle>
        <Button size="icon-sm" variant="ghost" aria-label="Close village" onClick={onClose}>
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
            <div className="grid grid-cols-2 gap-3 sm:max-w-md">
              <StatTile label="Troops received" value={formatTroops(data.totalTroops)} className="shadow-none" />
              <StatTile label="Senders" value={formatTroops(data.contributorCount)} className="shadow-none" />
            </div>
            {data.contributors.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nobody has sent defense to this village since the last reset.</p>
            ) : (
              <BarList
                onSelect={onMember}
                rows={data.contributors.map((c) => ({
                  id: c.userId,
                  name: data.users[c.userId]?.displayName ?? "Former member",
                  label: <MemberName member={data.users[c.userId]} account={c.account} />,
                  value: c.troops,
                  valueText: formatTroops(c.troops),
                }))}
              />
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
