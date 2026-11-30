import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownToLine, ArrowUpToLine, CheckCircle2, ChevronDown, GripVertical, Layers, MoreHorizontal, MoveVertical, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PageHeader } from "@/components/page-header";
import { ListSkeleton, Person, ProgressLine, ReportForm, RequestId, useNewRequestFlag, useRights } from "@/components/request-kit";
import { EmptyState, ErrorState } from "@/components/states";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { VillageChip } from "@/components/village-chip";
import { useAction } from "@/lib/actions";
import { apiSend } from "@/lib/api";
import { formatCoords, formatTroops } from "@/lib/format";
import { stackQuery, toVillage, usePageScope, useServerKey, type StackRequest } from "@/lib/requests";
import { formatRelative, useNow } from "@/lib/time";
import { cn } from "@/lib/utils";
import { EditStackDialog, MoveStackDialog, NewStackDialog } from "./stack-dialogs";
import { reorder, useReorder } from "./use-reorder";

/** Stack queue (`/stack`): the long-term stacking queue, in order. */
export function StackPage({ openNew, onNewHandled }: { openNew?: boolean; onNewHandled: () => void }) {
  const { guildId, confed, base } = usePageScope();
  const rights = useRights();
  const run = useAction();
  const { data, error, isPending, refetch } = useQuery(stackQuery(guildId, confed));
  const [newOpen, setNewOpen] = useState(false);
  useNewRequestFlag(openNew, () => setNewOpen(true), onNewHandled);

  const requests = data?.requests ?? [];
  const stillNeeded = requests.reduce((sum, r) => sum + Math.max(0, r.troopsNeeded - r.troopsSent), 0);

  return (
    <>
      <PageHeader
        title="Stack queue"
        description="Long-term defense, in order. Send to the top of the queue first."
        actions={
          <>
            {rights.canManage ? (
              <Button size="sm" variant="ghost" className="h-9 sm:h-8" onClick={() => void run(() => apiSend("POST", `${base}/stack/panel`))}>
                <RefreshCw /> Refresh Discord panel
              </Button>
            ) : null}
            {rights.canRequest ? (
              <Button size="sm" variant="primary" className="h-9 max-sm:flex-1 sm:h-8" onClick={() => setNewOpen(true)}>
                <Plus /> Request stack
              </Button>
            ) : null}
          </>
        }
      />
      {error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <ListSkeleton />
      ) : requests.length === 0 ? (
        <EmptyState icon={Layers} title="The queue is empty">
          {rights.canRequest ? "Request a stack when a village needs long-term defense." : "Nobody needs a stack right now."}
        </EmptyState>
      ) : (
        <div className="grid gap-3">
          <p className="text-sm text-muted-foreground">
            {requests.length} {requests.length === 1 ? "village" : "villages"} in the queue · <span className="tabular-nums">{formatTroops(stillNeeded)}</span> troops still needed
          </p>
          <StackList requests={requests} />
        </div>
      )}
      {data && data.recentlyCompleted.length > 0 ? <RecentlyCompleted rows={data.recentlyCompleted} /> : null}
      <NewStackDialog open={newOpen} onOpenChange={setNewOpen} />
    </>
  );
}

function StackList({ requests }: { requests: StackRequest[] }) {
  const { base } = usePageScope();
  const rights = useRights();
  const run = useAction();
  const [order, setOrder] = useState<number[] | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [editing, setEditing] = useState<StackRequest | null>(null);
  const [moving, setMoving] = useState<StackRequest | null>(null);
  const [removing, setRemoving] = useState<StackRequest | null>(null);
  const [announce, setAnnounce] = useState("");

  // A fresh queue from the server replaces the order the user dropped.
  useEffect(() => setOrder(null), [requests]);

  const byId = new Map(requests.map((r) => [r.id, r]));
  const ids = (order ?? requests.map((r) => r.id)).filter((id) => byId.has(id));
  const move = (id: number, toIndex: number) => {
    setOrder(reorder(ids, id, toIndex));
    setAnnounce(`Moved #${id} to position ${toIndex + 1} of ${ids.length}.`);
    void run(() => apiSend("POST", `${base}/stack/${id}/move`, { position: toIndex + 1 })).then((r) => {
      if (!r?.ok) setOrder(null);
    });
  };
  const drag = useReorder(ids, move);

  return (
    <>
      <ol className="grid gap-2" aria-label="Stack queue">
        {ids.map((id, index) => {
          const r = byId.get(id)!;
          return (
            <li key={id} ref={drag.register(id)} style={drag.rowStyle(id)}>
              <StackRow
                request={r}
                position={index + 1}
                total={ids.length}
                open={openId === id}
                onToggle={() => setOpenId(openId === id ? null : id)}
                dragging={drag.draggingId === id}
                handle={
                  rights.canManage ? (
                    <button
                      type="button"
                      {...drag.handleProps(id)}
                      onKeyDown={(e) => {
                        if (e.key === "ArrowUp" && index > 0) {
                          e.preventDefault();
                          move(id, index - 1);
                        } else if (e.key === "ArrowDown" && index < ids.length - 1) {
                          e.preventDefault();
                          move(id, index + 1);
                        }
                      }}
                      aria-label={`Reorder #${id}, position ${index + 1} of ${ids.length}. Drag, or press the up and down arrow keys.`}
                      className="flex w-7 shrink-0 cursor-grab touch-none items-center justify-center self-stretch rounded-l-lg text-muted-foreground transition-colors active:cursor-grabbing [@media(hover:hover)]:hover:bg-accent [@media(hover:hover)]:hover:text-foreground"
                    >
                      <GripVertical className="size-4" />
                    </button>
                  ) : null
                }
                menu={
                  rights.canEdit(r.requesterId) ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="icon-sm" variant="ghost" aria-label={`More for #${r.id}`}>
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setEditing(r)}>
                          <Pencil /> Edit
                        </DropdownMenuItem>
                        {rights.canManage ? (
                          <>
                            <DropdownMenuItem onSelect={() => setMoving(r)}>
                              <MoveVertical /> Move to position…
                            </DropdownMenuItem>
                            {index > 0 ? (
                              <DropdownMenuItem onSelect={() => move(id, 0)}>
                                <ArrowUpToLine /> Move to top
                              </DropdownMenuItem>
                            ) : null}
                            {index < ids.length - 1 ? (
                              <DropdownMenuItem onSelect={() => move(id, ids.length - 1)}>
                                <ArrowDownToLine /> Move to end
                              </DropdownMenuItem>
                            ) : null}
                          </>
                        ) : null}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={() => setRemoving(r)} className="text-danger [&_svg]:text-danger">
                          <Trash2 /> Remove
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null
                }
              />
            </li>
          );
        })}
      </ol>
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
      <EditStackDialog request={editing} onOpenChange={(open) => !open && setEditing(null)} />
      <MoveStackDialog request={moving} total={ids.length} onOpenChange={(open) => !open && setMoving(null)} />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={removing ? `Remove stack #${removing.id}?` : "Remove stack?"}
        description="It leaves the queue. You can undo this from the toast or the History page."
        confirmLabel="Remove"
        danger
        onConfirm={async () => {
          if (removing) await run(() => apiSend("DELETE", `${base}/stack/${removing.id}`));
        }}
      />
    </>
  );
}

function StackRow({
  request: r,
  position,
  total,
  open,
  onToggle,
  dragging,
  handle,
  menu,
}: {
  request: StackRequest;
  position: number;
  total: number;
  open: boolean;
  onToggle: () => void;
  dragging: boolean;
  handle: React.ReactNode;
  menu: React.ReactNode;
}) {
  const { base } = usePageScope();
  const serverKey = useServerKey();
  const run = useAction();
  const now = useNow();
  const remaining = Math.max(0, r.troopsNeeded - r.troopsSent);
  const panelId = `stack-send-${r.id}`;

  return (
    <article
      aria-label={`Position ${position} of ${total}: ${formatCoords(r.x, r.y)}`}
      className={cn(
        "flex rounded-lg border bg-card shadow-card transition-shadow",
        dragging && "shadow-pop ring-2 ring-ring/40",
        position === 1 && "border-primary/40",
      )}
    >
      {handle}
      <div className={cn("grid min-w-0 flex-1 gap-3 p-3 sm:p-4", handle ? "pl-1 sm:pl-2" : null)}>
        <div className="flex items-start gap-3">
          <span
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold tabular-nums",
              position === 1 ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
            )}
            aria-hidden
          >
            {position}
          </span>
          <div className="grid min-w-0 flex-1 gap-1">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <VillageChip village={toVillage(r, serverKey)} />
              <RequestId id={r.id} />
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
              <Person userId={r.requesterId} quiet />
              <span aria-hidden>·</span>
              <span>{formatRelative(r.createdAt, now)}</span>
            </div>
            {r.note ? <p className="text-sm break-words">{r.note}</p> : null}
          </div>
          {menu}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <ProgressLine sent={r.troopsSent} needed={r.troopsNeeded} unit="troops" className="min-w-40 flex-1" />
          <Button size="sm" variant={open ? "secondary" : position === 1 ? "primary" : "outline"} onClick={onToggle} aria-expanded={open} aria-controls={panelId} className="max-sm:flex-1">
            {open ? "Close" : "Report sent"}
            <ChevronDown className={cn("transition-transform duration-200", open && "rotate-180")} />
          </Button>
        </div>
        {open ? (
          <div id={panelId} className="grid gap-4 rounded-md border bg-background/60 p-3 data-[state=open]:animate-pop-in" data-state="open">
            <ReportForm
              unit="troops"
              remaining={remaining}
              submitLabel="Report sent"
              autoFocus
              onSubmit={async (troops, forUserId) => {
                const result = await run(() => apiSend("POST", `${base}/stack/${r.id}/sent`, { troops, forUserId }));
                return result?.ok ?? false;
              }}
            />
            {r.contributors.length > 0 ? (
              <div className="grid gap-1.5">
                <h3 className="text-xs font-medium text-muted-foreground">Sent so far</h3>
                <ul className="grid gap-1">
                  {[...r.contributors]
                    .sort((a, b) => b.troops - a.troops)
                    .map((c) => (
                      <li key={c.userId} className="flex items-center justify-between gap-3 text-sm">
                        <Person userId={c.userId} />
                        <span className="tabular-nums">{formatTroops(c.troops)}</span>
                      </li>
                    ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </article>
  );
}

function RecentlyCompleted({ rows }: { rows: { id: number; x: number; y: number; completedBy: string }[] }) {
  const serverKey = useServerKey();
  return (
    <section className="mt-8 grid gap-2" aria-labelledby="stack-done">
      <h2 id="stack-done" className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
        <CheckCircle2 className="size-4 text-success" /> Recently filled
      </h2>
      <ul className="grid gap-1.5 sm:grid-cols-2">
        {rows.map((r) => (
          <li key={r.id} className="flex min-w-0 items-center gap-2 rounded-md border bg-card/60 px-3 py-2 text-sm">
            <VillageChip village={toVillage({ x: r.x, y: r.y, village: null }, serverKey)} />
            <RequestId id={r.id} />
            <span className="ml-auto min-w-0 truncate text-xs text-muted-foreground">
              {/^\d+$/.test(r.completedBy) ? <Person userId={r.completedBy} quiet className="text-xs" /> : "Marked done"}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
