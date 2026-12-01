import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { MapPin, SlidersHorizontal, UserRound } from "lucide-react";
import { DataTable } from "@/components/data-table";
import { MemberName } from "@/components/member-name";
import { MemberPicker, type MemberOption } from "@/components/member-picker";
import { StatTile } from "@/components/stat-tile";
import { EmptyState, ErrorState } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { VillageChip } from "@/components/village-chip";
import { formatCoords, formatTroops } from "@/lib/format";
import type { ScopeValue } from "@/lib/scope";
import { AdjustStatsDialog } from "./admin-actions";
import { contributionsQuery, leaderboardQuery, userStatsQuery, type UserStats } from "./api";
import { DailyChart } from "./leaderboard-tab";
import { toVillage } from "./shared";

type VillageRow = UserStats["villages"][number];

/** `/stats me` and `/stats user`: one member's total, villages and troops per day. */
export function MemberTab({
  scope,
  world,
  timeZone,
  userId,
  onUser,
}: {
  scope: ScopeValue;
  world?: string;
  timeZone?: string;
  userId?: string;
  onUser: (userId?: string) => void;
}) {
  const stats = useQuery(userStatsQuery(scope.guild.id, scope.confed, userId ?? "me", world));
  const board = useQuery(leaderboardQuery(scope.guild.id, scope.confed, world));
  const contrib = useQuery(contributionsQuery(scope.guild.id, scope.confed, world));
  /** Adjustments write to the current world, so a past world hides them. */
  const canAdjust = !!scope.hints?.isConfigAdmin && !world;
  const [adjustOpen, setAdjustOpen] = useState(false);
  const data = stats.data;
  const rank = data ? board.data?.entries.find((e) => e.userId === data.userId)?.rank : undefined;
  const option: MemberOption | null =
    data?.user ? { id: data.user.id, username: data.user.username, displayName: data.user.displayName, avatarUrl: data.user.avatarUrl, account: data.account } : null;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid min-w-0 flex-1 gap-1.5 sm:max-w-sm">
          <Label htmlFor="stats-member">Member</Label>
          <MemberPicker id="stats-member" value={userId ? option : null} onChange={(m) => onUser(m?.id)} placeholder="You. Search members" />
        </div>
        {userId ? (
          <Button size="sm" variant="ghost" onClick={() => onUser(undefined)}>
            <UserRound /> Show mine
          </Button>
        ) : null}
        {canAdjust && data ? (
          <Button size="sm" variant="secondary" onClick={() => setAdjustOpen(true)}>
            <SlidersHorizontal /> Adjust for this member
          </Button>
        ) : null}
      </div>
      {stats.error ? (
        <ErrorState error={stats.error} onRetry={() => void stats.refetch()} />
      ) : !data ? (
        <Skeleton className="h-64" />
      ) : (
        <>
          <Card>
            <CardContent className="flex flex-wrap items-center gap-x-6 gap-y-4 pt-4">
              <MemberName member={data.user} account={data.account ?? "no linked account"} className="min-w-0 flex-1 text-base font-medium" />
              <div className="grid w-full grid-cols-3 gap-3 sm:w-auto">
                <StatTile label="Troops sent" value={formatTroops(data.totalTroops)} className="shadow-none" />
                <StatTile label="Villages" value={formatTroops(data.villageCount)} className="shadow-none" />
                <StatTile label="Rank" value={rank ? `#${rank}` : "None"} className="shadow-none" />
              </div>
            </CardContent>
          </Card>
          {data.villages.length === 0 ? (
            <EmptyState icon={MapPin} title={userId ? "This member has sent no defense yet" : "You have sent no defense yet"}>
              Report troops on a stack request or a def call, and they count here.
            </EmptyState>
          ) : (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <DataTable
                data={data.villages}
                columns={VILLAGE_COLUMNS}
                getRowId={(v) => `${v.x}|${v.y}`}
                initialSort={[{ id: "troops", desc: true }]}
                filterPlaceholder="Filter villages"
              />
              <Card className="self-start max-lg:order-first">
                <CardHeader>
                  <CardTitle>Troops per day</CardTitle>
                </CardHeader>
                <CardContent>
                  <DailyChart contributions={contrib.data} error={contrib.error} timeZone={timeZone} userId={data.userId} />
                </CardContent>
              </Card>
            </div>
          )}
        </>
      )}
      {canAdjust ? <AdjustStatsDialog scope={scope} open={adjustOpen} onOpenChange={setAdjustOpen} initialMember={option} /> : null}
    </div>
  );
}

const VILLAGE_COLUMNS: ColumnDef<VillageRow, any>[] = [
  {
    id: "village",
    header: "Village",
    accessorFn: (v) => `${formatCoords(v.x, v.y)} ${v.villageName ?? ""} ${v.playerName ?? ""} ${v.allianceName ?? ""}`,
    enableSorting: false,
    cell: ({ row }) => <VillageChip village={toVillage(row.original)} />,
  },
  { id: "player", header: "Owner", accessorFn: (v) => v.playerName ?? "", cell: ({ row }) => row.original.playerName ?? <span className="text-muted-foreground">Unknown</span> },
  { id: "troops", accessorKey: "troops", header: "Troops", meta: { numeric: true }, cell: ({ getValue }) => formatTroops(getValue()) },
];
