import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { BarChart3, Trophy } from "lucide-react";
import { BarList } from "@/components/bar-list";
import { DataTable } from "@/components/data-table";
import { MemberName } from "@/components/member-name";
import { StatTile } from "@/components/stat-tile";
import { EmptyState, ErrorState } from "@/components/states";
import { TrendChart } from "@/components/trend-chart";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatTroops } from "@/lib/format";
import type { ScopeValue } from "@/lib/scope";
import { contributionsQuery, leaderboardQuery, type Contributions, type Leaderboard } from "./api";
import { dailyTotals } from "./daily";

type Row = Leaderboard["entries"][number] & { name: string };

const DAY = 86_400_000;
const TOP = 15;

/** Day labels: points sit at UTC midnight of the server-zone day (`dailyTotals`). */
export const dayTick = (at: number) => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
export const dayFull = (at: number) => new Date(at).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** `/stats leaderboard`: headline numbers, top 15 bars, troops per day, and the full sortable table. */
export function LeaderboardTab({ scope, world, timeZone, onMember }: { scope: ScopeValue; world?: string; timeZone?: string; onMember: (userId: string) => void }) {
  const board = useQuery(leaderboardQuery(scope.guild.id, scope.confed, world));
  const contrib = useQuery(contributionsQuery(scope.guild.id, scope.confed, world));

  const rows = useMemo<Row[]>(
    () => (board.data?.entries ?? []).map((e) => ({ ...e, name: board.data?.users[e.userId]?.displayName ?? "Former member" })),
    [board.data],
  );

  if (board.error) return <ErrorState error={board.error} onRetry={() => void board.refetch()} />;
  if (!board.data) return <LeaderboardSkeleton />;
  if (rows.length === 0)
    return (
      <EmptyState icon={Trophy} title="No defense sent yet">
        The leaderboard fills as members report troops on stack requests and def calls.
      </EmptyState>
    );

  const users = board.data.users;
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatTile label="Troops sent" value={formatTroops(board.data.totalTroops)} />
        <StatTile label="Members who sent" value={formatTroops(rows.length)} />
        <StatTile label="Last 7 days" value={contrib.data ? formatTroops(lastDays(contrib.data, 7)) : "…"} className="max-sm:col-span-2" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Top {Math.min(TOP, rows.length)} members</CardTitle>
          </CardHeader>
          <CardContent>
            <BarList
              onSelect={onMember}
              rows={rows.slice(0, TOP).map((r) => ({
                id: r.userId,
                name: r.name,
                label: <MemberName member={users[r.userId]} account={r.account} />,
                value: r.totalTroops,
                valueText: formatTroops(r.totalTroops),
              }))}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Troops per day</CardTitle>
          </CardHeader>
          <CardContent>
            <DailyChart contributions={contrib.data} error={contrib.error} timeZone={timeZone} />
          </CardContent>
        </Card>
      </div>
      <DataTable
        data={rows}
        columns={COLUMNS(users)}
        getRowId={(r) => r.userId}
        filterPlaceholder="Filter members or accounts"
        onRowClick={(r) => onMember(r.userId)}
        card={(row) => (
          <button
            type="button"
            onClick={() => onMember(row.original.userId)}
            className="flex w-full items-center gap-3 rounded-lg border bg-card p-3 text-left text-sm shadow-card"
          >
            <span className="w-6 text-right text-xs text-muted-foreground tabular-nums">{row.original.rank}</span>
            <MemberName member={users[row.original.userId]} account={row.original.account} className="flex-1" />
            <span className="grid text-right">
              <span className="font-medium tabular-nums">{formatTroops(row.original.totalTroops)}</span>
              <span className="text-xs text-muted-foreground">{plural(row.original.villageCount, "village")}</span>
            </span>
          </button>
        )}
      />
    </div>
  );
}

const COLUMNS = (users: Leaderboard["users"]): ColumnDef<Row, any>[] => [
  { accessorKey: "rank", header: "#", meta: { numeric: true, className: "w-12" } },
  {
    id: "member",
    header: "Member",
    accessorFn: (r) => `${r.name} ${r.account ?? ""}`,
    sortingFn: (a, b) => a.original.name.localeCompare(b.original.name),
    cell: ({ row }) => <MemberName member={users[row.original.userId]} />,
  },
  { accessorKey: "account", header: "Account", cell: ({ getValue }) => getValue() ?? <span className="text-muted-foreground">Not linked</span> },
  { accessorKey: "totalTroops", header: "Troops", meta: { numeric: true }, cell: ({ getValue }) => formatTroops(getValue()) },
  { accessorKey: "villageCount", header: "Villages", meta: { numeric: true } },
];

export function DailyChart({ contributions, error, timeZone, userId }: { contributions?: Contributions; error: unknown; timeZone?: string; userId?: string }) {
  if (error) return <ErrorState error={error} />;
  if (!contributions) return <Skeleton className="h-[320px]" />;
  const rows = userId ? contributions.contributions.filter((c) => c.userId === userId) : contributions.contributions;
  const points = dailyTotals(rows, timeZone);
  if (points.length === 0) return <EmptyState icon={BarChart3} title="No reports with a date yet" className="h-[320px] justify-center" />;
  return <TrendChart points={points} label="Troops per day" formatValue={formatTroops} formatTick={dayTick} formatAt={dayFull} height={320} />;
}

function lastDays(data: Contributions, days: number): number {
  const since = Date.now() - days * DAY;
  return data.contributions.reduce((sum, c) => (c.timestamp >= since ? sum + c.troops : sum), 0);
}

export const plural = (n: number, word: string) => `${formatTroops(n)} ${word}${n === 1 ? "" : "s"}`;

function LeaderboardSkeleton() {
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-[74px]" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-80" />
        <Skeleton className="h-80" />
      </div>
    </div>
  );
}
