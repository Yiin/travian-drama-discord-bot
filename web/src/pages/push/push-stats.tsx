import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { createColumnHelper } from "@tanstack/react-table";
import { ArrowLeftRight, Loader2, Trophy } from "lucide-react";
import { DataTable } from "@/components/data-table";
import { AmountField, ListSkeleton, useRights } from "@/components/request-kit";
import { EmptyState, ErrorState } from "@/components/states";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
} from "@/components/ui/dialog";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { VillageChip } from "@/components/village-chip";
import { WorldPicker } from "@/components/world-picker";
import { useAction } from "@/lib/actions";
import { apiSend } from "@/lib/api";
import { parseAmount } from "@/lib/amount";
import { formatNumber, formatResources } from "@/lib/format";
import {
  lookupQuery,
  playerPushStatsQuery,
  pushStatsQuery,
  toVillage,
  usePageScope,
  usePeople,
  useServerKey,
  type PushLeaderRow,
} from "@/lib/requests";
import { cn } from "@/lib/utils";
import { worldsQuery } from "../stats/api";
import { AccountField } from "./push-dialogs";

type Ranked = PushLeaderRow & { rank: number };
const col = createColumnHelper<Ranked>();

const columns = [
  col.accessor("rank", {
    header: "#",
    meta: { numeric: true, className: "w-12" },
    cell: (c) => <Rank rank={c.getValue()} />,
  }),
  col.accessor("accountName", {
    header: "Account",
    cell: (c) => <span className="font-medium">{c.getValue()}</span>,
  }),
  col.accessor("totalResources", {
    header: "Resources sent",
    meta: { numeric: true },
    cell: (c) => formatResources(c.getValue()),
  }),
  col.accessor("villageCount", { header: "Villages", meta: { numeric: true } }),
];

function Rank({ rank }: { rank: number }) {
  return (
    <span
      className={cn(
        "tabular-nums",
        rank <= 3 ? "font-semibold text-primary-text" : "text-muted-foreground",
      )}
    >
      {rank}
    </span>
  );
}

/** Push stats (`/push stats …`): who pushed the most resources in this confed, per game world. */
export function PushStats() {
  const { guildId, confed } = usePageScope();
  const { isConfigAdmin } = useRights();
  const { data: worlds } = useQuery(worldsQuery(guildId, confed));
  /** The picked past world, or undefined for the current one (the server's default). */
  const [world, setWorld] = useState<string | undefined>();
  const query = useQuery(pushStatsQuery(guildId, confed, world));
  const [player, setPlayer] = useState<string | null>(null);
  const rows: Ranked[] = (query.data ?? []).map((r, i) => ({
    ...r,
    rank: i + 1,
  }));

  const picker = worlds ? (
    <div className="mb-3 flex">
      <WorldPicker
        worlds={worlds}
        value={world}
        onChange={(picked) => {
          setWorld(picked);
          setPlayer(null);
        }}
      />
    </div>
  ) : null;

  if (query.error)
    return (
      <>
        {picker}
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </>
    );
  if (query.isPending)
    return (
      <>
        {picker}
        <ListSkeleton rows={4} />
      </>
    );
  return (
    <>
      {picker}
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.accountName}
        filterPlaceholder="Find an account"
        onRowClick={(r) => setPlayer(r.accountName)}
        empty={
          <EmptyState icon={Trophy} title="No push stats yet">
            Totals appear here once someone reports resources sent to a push.
          </EmptyState>
        }
        card={(row) => (
          <button
            type="button"
            onClick={() => setPlayer(row.original.accountName)}
            className="flex w-full items-center gap-3 rounded-lg border bg-card p-3 text-left shadow-card"
          >
            <Rank rank={row.original.rank} />
            <span className="min-w-0 flex-1 truncate font-medium">
              {row.original.accountName}
            </span>
            <span className="text-right text-sm tabular-nums">
              {formatResources(row.original.totalResources)}
              <span className="block text-xs text-muted-foreground">
                {row.original.villageCount}{" "}
                {row.original.villageCount === 1 ? "village" : "villages"}
              </span>
            </span>
          </button>
        )}
      />
      {isConfigAdmin && !world ? (
        <p className="mt-3 text-xs text-muted-foreground">
          Open a player to set or transfer their total. Those changes cannot be
          undone.
        </p>
      ) : null}
      <Sheet open={player !== null} onOpenChange={(o) => !o && setPlayer(null)}>
        {player ? (
          <PlayerSheet name={player} world={world} onMoved={setPlayer} />
        ) : null}
      </Sheet>
    </>
  );
}

function PlayerSheet({
  name,
  world,
  onMoved,
}: {
  name: string;
  /** A past world, or undefined for the current one. Edits only apply to the current world. */
  world?: string;
  onMoved: (name: string) => void;
}) {
  const { guildId, confed } = usePageScope();
  const { isConfigAdmin } = useRights();
  const query = useQuery(playerPushStatsQuery(guildId, confed, name, world));
  const [dialog, setDialog] = useState<"set" | "transfer" | null>(null);
  const stats = query.data;
  const villages = [...(stats?.villages ?? [])].sort(
    (a, b) => b.resources - a.resources,
  );

  return (
    <SheetContent
      title={name}
      description="Resources this account pushed, by target village."
    >
      {query.error ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : !stats ? (
        <Skeleton className="h-32 rounded-lg" />
      ) : (
        <>
          <section className="grid grid-cols-2 gap-2">
            <Stat
              label="Total sent"
              value={formatResources(stats.totalResources)}
              title={`${formatNumber(stats.totalResources)} resources`}
            />
            <Stat label="Villages pushed" value={String(villages.length)} />
          </section>
          <section className="grid gap-2">
            <h3 className="text-sm font-medium">By village</h3>
            {villages.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No village totals.
              </p>
            ) : (
              <ul className="grid gap-1">
                {villages.map((v) => (
                  <li
                    key={`${v.x}|${v.y}`}
                    className="flex min-h-9 items-center justify-between gap-3 rounded-md px-2 text-sm odd:bg-muted/50"
                  >
                    <StatsVillage x={v.x} y={v.y} pastWorld={!!world} />
                    <span className="tabular-nums">
                      {formatResources(v.resources)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {isConfigAdmin && !world ? (
            <div className="flex flex-wrap gap-2 border-t pt-4">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setDialog("set")}
              >
                Set total
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setDialog("transfer")}
              >
                <ArrowLeftRight /> Transfer total
              </Button>
            </div>
          ) : null}
          {dialog === "set" ? (
            <SetTotalDialog
              name={name}
              current={stats.totalResources}
              onOpenChange={(o) => !o && setDialog(null)}
            />
          ) : null}
          {dialog === "transfer" ? (
            <TransferTotalDialog
              name={name}
              current={stats.totalResources}
              onOpenChange={(o) => !o && setDialog(null)}
              onMoved={onMoved}
            />
          ) : null}
        </>
      )}
    </SheetContent>
  );
}

/**
 * Push stats keep only coordinates; the map data names the village. The map is
 * the current world's, so a past world shows bare coordinates.
 */
function StatsVillage({ x, y, pastWorld }: { x: number; y: number; pastWorld: boolean }) {
  const { guildId } = usePageScope();
  const serverKey = useServerKey();
  const { data } = useQuery({ ...lookupQuery(guildId, `${x}|${y}`), enabled: !pastWorld });
  const v = data?.kind === "village" ? data.village : null;
  const village = v
    ? {
        villageName: v.villageName,
        playerName: v.playerName,
        allianceName: v.allianceName ?? "",
        population: v.population,
      }
    : null;
  return <VillageChip village={toVillage({ x, y, village }, pastWorld ? null : serverKey)} />;
}

function Stat({
  label,
  value,
  title,
}: {
  label: string;
  value: string;
  title?: string;
}) {
  return (
    <div className="rounded-lg border bg-card p-3" title={title}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}

const NOT_UNDOABLE = "This cannot be undone.";

/** `/push stats edit`: config admins set an account's total. */
function SetTotalDialog({
  name,
  current,
  onOpenChange,
}: {
  name: string;
  current: number;
  onOpenChange: (open: boolean) => void;
}) {
  const { base } = usePageScope();
  const run = useAction();
  const [value, setValue] = useState(String(current));
  const [busy, setBusy] = useState(false);
  const amount = parseAmount(value);
  const ready = amount !== null && amount !== current;
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent
        title={`Set ${name}'s total`}
        description={`Now ${formatResources(current)}. ${NOT_UNDOABLE}`}
      >
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!ready || busy) return;
            setBusy(true);
            const result = await run(() =>
              apiSend(
                "PUT",
                `${base}/push-stats/players/${encodeURIComponent(name)}`,
                { amount },
              ),
            );
            setBusy(false);
            if (result?.ok) onOpenChange(false);
          }}
        >
          <AmountField
            label="New total"
            value={value}
            onChange={setValue}
            unit="resources"
            allowZero
            autoFocus
          />
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" variant="primary" disabled={!ready || busy}>
              {busy ? <Loader2 className="animate-spin" /> : null} Set total
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** `/push stats transfer`: move an account's whole total onto another account. */
function TransferTotalDialog({
  name,
  current,
  onOpenChange,
  onMoved,
}: {
  name: string;
  current: number;
  onOpenChange: (open: boolean) => void;
  onMoved: (name: string) => void;
}) {
  const { base } = usePageScope();
  const people = usePeople();
  const run = useAction();
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const target = to.trim();
  const ready = target !== "" && target.toLowerCase() !== name.toLowerCase();
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent
        title={`Transfer ${name}'s total`}
        description={`Moves all ${formatResources(current)} onto another account and leaves ${name} at zero. ${NOT_UNDOABLE}`}
      >
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!ready || busy) return;
            setBusy(true);
            const result = await run(() =>
              apiSend("POST", `${base}/push-stats/transfer`, {
                from: name,
                to: target,
              }),
            );
            setBusy(false);
            if (result?.ok) {
              onOpenChange(false);
              onMoved(target);
            }
          }}
        >
          <AccountField
            label="To"
            value={to}
            onChange={setTo}
            options={people
              .accounts()
              .filter((a) => a.toLowerCase() !== name.toLowerCase())}
            autoFocus
          />
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" variant="primary" disabled={!ready || busy}>
              {busy ? <Loader2 className="animate-spin" /> : null} Transfer
              total
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
