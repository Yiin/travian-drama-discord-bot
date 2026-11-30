import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { createColumnHelper } from "@tanstack/react-table";
import { History, Loader2, Undo2 } from "lucide-react";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import {
  ListSkeleton,
  Person,
  RequestId,
  StatusTabs,
  useRights,
} from "@/components/request-kit";
import { EmptyState, ErrorState } from "@/components/states";
import { TimeDisplay } from "@/components/time-display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAction } from "@/lib/actions";
import { apiSend } from "@/lib/api";
import {
  historyQuery,
  usePageScope,
  usePeople,
  type HistoryRow,
} from "@/lib/requests";
import { formatRelative, useNow } from "@/lib/time";
import { areaOf, AREA_LABEL } from "./areas";

type Filter = "all" | "mine" | "undoable";
const col = createColumnHelper<HistoryRow>();

/** History (`/undo`): the last 50 actions in this confed, with Undo where you may undo. */
export function HistoryPage() {
  const { guildId, confed } = usePageScope();
  const { myUserId } = useRights();
  const query = useQuery(historyQuery(guildId, confed));
  const people = usePeople(query.data?.map((r) => r.userId));
  const [filter, setFilter] = useState<Filter>("all");
  const all = query.data ?? [];
  const rows = all.filter((r) =>
    filter === "mine"
      ? r.userId === myUserId
      : filter === "undoable"
        ? r.canUndo
        : true,
  );

  const columns = [
    col.accessor("timestamp", {
      header: "When",
      cell: (c) => <When at={c.getValue()} />,
      meta: { className: "w-36 whitespace-nowrap" },
    }),
    // The accessor gives the filter box the member's name.
    col.accessor((r) => people.person(r.userId).name, {
      id: "member",
      header: "Member",
      cell: (c) => <Person userId={c.row.original.userId} />,
    }),
    col.accessor((r) => `${AREA_LABEL[areaOf(r.type)]} ${r.description}`, {
      id: "description",
      header: "What",
      enableSorting: false,
      cell: (c) => <What row={c.row.original} />,
    }),
    col.display({
      id: "state",
      header: () => <span className="sr-only">Undo</span>,
      cell: (c) => <UndoCell row={c.row.original} />,
      meta: { className: "w-28 text-right" },
    }),
  ];

  return (
    <>
      <PageHeader
        title="History"
        description="The last 50 actions in this confed. Undo your own, or anyone's if you manage requests."
      />
      {query.error ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : query.isPending ? (
        <ListSkeleton rows={6} />
      ) : (
        <DataTable
          data={rows}
          columns={columns}
          getRowId={(r) => String(r.id)}
          initialSort={[{ id: "timestamp", desc: true }]}
          filterPlaceholder="Search member, coordinates or action"
          toolbar={
            <div className="max-sm:w-full">
              <StatusTabs
                label="Show"
                value={filter}
                onChange={setFilter}
                tabs={[
                  { value: "all", label: "All", count: all.length },
                  {
                    value: "mine",
                    label: "Mine",
                    count: all.filter((r) => r.userId === myUserId).length,
                  },
                  {
                    value: "undoable",
                    label: "Can undo",
                    count: all.filter((r) => r.canUndo).length,
                  },
                ]}
              />
            </div>
          }
          empty={
            <EmptyState
              icon={History}
              title={all.length === 0 ? "No actions yet" : "Nothing matches"}
            >
              {all.length === 0
                ? "Requests, reports and edits show up here."
                : "Try another filter."}
            </EmptyState>
          }
          card={(row) => (
            <article className="grid gap-2 rounded-lg border bg-card p-3 shadow-card">
              <div className="flex items-center justify-between gap-2 text-sm">
                <Person userId={row.original.userId} />
                <When at={row.original.timestamp} />
              </div>
              <What row={row.original} />
              <div className="flex justify-end">
                <UndoCell row={row.original} />
              </div>
            </article>
          )}
        />
      )}
    </>
  );
}

function When({ at }: { at: number }) {
  const now = useNow();
  return (
    <span className="grid text-sm">
      <span>{formatRelative(at, now)}</span>
      <TimeDisplay at={at} className="text-xs text-muted-foreground" />
    </span>
  );
}

function What({ row }: { row: HistoryRow }) {
  const area = areaOf(row.type);
  const dim = row.undone || row.expired;
  return (
    <span className="grid gap-0.5">
      <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        {AREA_LABEL[area]}
        {row.requestId !== undefined && row.requestId !== null ? (
          <RequestId id={row.requestId} prefix={area === "scout" ? "S" : ""} />
        ) : null}
      </span>
      <span
        className={
          dim
            ? "text-muted-foreground line-through decoration-muted-foreground/50"
            : undefined
        }
      >
        {row.description}
      </span>
    </span>
  );
}

function UndoCell({ row }: { row: HistoryRow }) {
  const { base } = usePageScope();
  const run = useAction();
  const [busy, setBusy] = useState(false);
  if (row.undone) return <Badge tone="closed">Undone</Badge>;
  if (row.expired)
    return (
      <Badge tone="neutral" title="This action can no longer be undone.">
        Expired
      </Badge>
    );
  if (!row.canUndo) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      onClick={async (e) => {
        e.stopPropagation();
        setBusy(true);
        await run(() => apiSend("POST", `${base}/history/${row.id}/undo`));
        setBusy(false);
      }}
    >
      {busy ? <Loader2 className="animate-spin" /> : <Undo2 />} Undo
    </Button>
  );
}
