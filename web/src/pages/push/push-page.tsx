import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeftRight, ChevronRight, ExternalLink, Lock, Package, Pencil, Plus, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PageHeader } from "@/components/page-header";
import { ContributionList, ListSkeleton, Person, ProgressLine, ReportForm, RequestId, StatusTabs, useNewRequestFlag, useRights } from "@/components/request-kit";
import { EmptyState, ErrorState } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Tooltip } from "@/components/ui/tooltip";
import { VillageChip } from "@/components/village-chip";
import { useAction } from "@/lib/actions";
import { apiSend } from "@/lib/api";
import { formatCoords, formatResources } from "@/lib/format";
import { pushesQuery, toVillage, usePageScope, usePeople, useServerKey, type Push } from "@/lib/requests";
import { formatRelative, useNow } from "@/lib/time";
import { EditPushDialog, NewPushDialog, TransferContributionDialog } from "./push-dialogs";
import { PushStats } from "./push-stats";

type Tab = "open" | "closed" | "stats";

/** Pushes (`/push`): villages that need resources, one thread each in Discord, plus the push leaderboard. */
export function PushPage({ openNew, onNewHandled }: { openNew?: boolean; onNewHandled: () => void }) {
  const { guildId, confed } = usePageScope();
  const rights = useRights();
  const [tab, setTab] = useState<Tab>("open");
  const [newOpen, setNewOpen] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  useNewRequestFlag(openNew, () => setNewOpen(true), onNewHandled);

  const open = useQuery(pushesQuery(guildId, confed, "open"));
  const closed = useQuery(pushesQuery(guildId, confed, "closed"));
  const current = tab === "closed" ? closed : open;
  // Open: least done first, so the pushes that need help most lead. Closed: newest first.
  const rows = [...(current.data ?? [])].sort((a, b) =>
    tab === "open" ? Number(a.completed) - Number(b.completed) || a.resourcesSent / a.resourcesNeeded - b.resourcesSent / b.resourcesNeeded : b.createdAt - a.createdAt,
  );
  const push = [...(open.data ?? []), ...(closed.data ?? [])].find((p) => p.id === selected) ?? null;

  return (
    <>
      <PageHeader
        title="Pushes"
        description="Villages that need resources. The least filled push comes first."
        actions={
          rights.canRequest ? (
            <Button size="sm" variant="primary" className="h-9 max-sm:flex-1 sm:h-8" onClick={() => setNewOpen(true)}>
              <Plus /> Request push
            </Button>
          ) : null
        }
      />
      <div className="mb-4">
        <StatusTabs
          label="Push view"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: "open", label: "Open", count: open.data?.length },
            { value: "closed", label: "Closed", count: closed.data?.length },
            { value: "stats", label: "Push stats" },
          ]}
        />
      </div>
      <div role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === "stats" ? (
          <PushStats />
        ) : current.error ? (
          <ErrorState error={current.error} onRetry={() => void current.refetch()} />
        ) : current.isPending ? (
          <ListSkeleton rows={3} />
        ) : rows.length === 0 ? (
          <EmptyState icon={Package} title={tab === "open" ? "No open pushes" : "No closed pushes"}>
            {tab === "open" ? (rights.canRequest ? "Request a push when a village needs resources." : "No village needs resources right now.") : null}
          </EmptyState>
        ) : (
          <ul className="grid gap-2">
            {rows.map((p) => (
              <li key={p.id}>
                <PushRow push={p} onOpen={() => setSelected(p.id)} />
              </li>
            ))}
          </ul>
        )}
      </div>
      <Sheet open={push !== null} onOpenChange={(o) => !o && setSelected(null)}>
        {push ? <PushSheet push={push} onDeleted={() => setSelected(null)} /> : null}
      </Sheet>
      <NewPushDialog open={newOpen} onOpenChange={setNewOpen} />
    </>
  );
}

function StatusBadge({ push }: { push: Push }) {
  if (push.status === "closed") return <Badge tone="closed">Closed</Badge>;
  if (push.completed) return <Badge tone="done">Filled</Badge>;
  return null;
}

function PushRow({ push: p, onOpen }: { push: Push; onOpen: () => void }) {
  const serverKey = useServerKey();
  const now = useNow();
  const top = p.contributors.slice(0, 3);
  return (
    <article className="relative grid gap-3 rounded-lg border bg-card p-3 shadow-card transition-colors sm:grid-cols-[minmax(0,1fr)_14rem_auto] sm:items-center sm:gap-4 sm:p-4 [@media(hover:hover)]:hover:border-ring/50">
      <div className="grid min-w-0 gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <VillageChip village={toVillage(p, serverKey)} className="relative z-10" />
          <RequestId id={p.id} />
          <StatusBadge push={p} />
        </div>
        <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
          For <span className="font-medium text-foreground">{p.requesterAccount}</span> · {formatRelative(p.createdAt, now)}
          {top.length ? (
            <span className="truncate max-sm:hidden">
              {" "}
              · Top: {top.map((c) => `${c.accountName} ${formatResources(c.resources)}`).join(", ")}
            </span>
          ) : null}
        </p>
      </div>
      <ProgressLine sent={p.resourcesSent} needed={p.resourcesNeeded} unit="resources" />
      <button type="button" onClick={onOpen} className="inline-flex items-center justify-end gap-1 text-sm font-medium text-primary-text after:absolute after:inset-0 after:rounded-lg">
        <span className="sm:sr-only">Details</span>
        <span className="sr-only"> for push #{p.id} at {formatCoords(p.x, p.y)}</span>
        <ChevronRight className="size-4" />
      </button>
    </article>
  );
}

function PushSheet({ push: p, onDeleted }: { push: Push; onDeleted: () => void }) {
  const { base } = usePageScope();
  const rights = useRights();
  const people = usePeople();
  const serverKey = useServerKey();
  const run = useAction();
  const now = useNow();
  const [dialog, setDialog] = useState<"edit" | "transfer" | "close" | "delete" | null>(null);
  const remaining = Math.max(0, p.resourcesNeeded - p.resourcesSent);
  const isMine = (account: string) => account.toLowerCase() === people.myAccount?.toLowerCase();
  const isOpen = p.status === "open";
  const canEdit = rights.canEdit(p.requesterId);
  const setDialogOpen = (name: typeof dialog) => (o: boolean) => setDialog(o ? name : null);

  return (
    <SheetContent
      title={
        <span className="flex items-center gap-2">
          Push <RequestId id={p.id} className="text-sm" />
          {isOpen && !p.completed ? <Badge tone="open">Open</Badge> : <StatusBadge push={p} />}
        </span>
      }
      description={<VillageChip village={toVillage(p, serverKey)} className="mt-1" />}
    >
      <section className="grid gap-3 rounded-lg border bg-card p-3">
        <div className="flex items-end gap-2">
          <ProgressLine sent={p.resourcesSent} needed={p.resourcesNeeded} unit="resources" className="flex-1" />
          {isOpen && canEdit ? (
            <Tooltip content="Edit amount">
              <Button size="icon-sm" variant="ghost" className="-mr-1 -mb-1" aria-label="Edit how much this push needs" onClick={() => setDialog("edit")}>
                <Pencil />
              </Button>
            </Tooltip>
          ) : null}
        </div>
        <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          Requested by <Person userId={p.requesterId} quiet /> for {p.requesterAccount} · {formatRelative(p.createdAt, now)}
        </p>
      </section>

      {isOpen ? (
        <section className="grid gap-2">
          <h3 className="text-sm font-medium">Report resources sent</h3>
          <ReportForm
            unit="resources"
            remaining={remaining}
            submitLabel="Report sent"
            onSubmit={async (amount, forUserId) => (await run(() => apiSend("POST", `${base}/pushes/${p.id}/sent`, { amount, forUserId })))?.ok ?? false}
          />
        </section>
      ) : null}

      <section className="grid gap-2">
        <h3 className="flex items-baseline justify-between gap-2 text-sm font-medium">
          Sent so far
          <span className="flex items-center gap-2">
            <span className="text-xs font-normal text-muted-foreground tabular-nums">
              {p.contributors.length} {p.contributors.length === 1 ? "account" : "accounts"}
            </span>
            {rights.canManage && p.contributors.length > 0 ? (
              <Button
                size="sm"
                variant="ghost"
                className="h-7"
                onClick={() => setDialog("transfer")}
              >
                <ArrowLeftRight /> Transfer
              </Button>
            ) : null}
          </span>
        </h3>
        <ContributionList
          rows={p.contributors.map((c) => ({ account: c.accountName, amount: c.resources }))}
          unit="resources"
          canEdit={(account) => rights.canManage || isMine(account)}
          onSave={async (account, amount) =>
            (await run(() => apiSend("PUT", `${base}/pushes/${p.id}/contributions/${encodeURIComponent(account)}`, { amount })))?.ok ?? false
          }
        />
      </section>

      <div className="flex flex-wrap gap-2 border-t pt-4">
        {p.threadUrl ? (
          <Button asChild size="sm" variant="outline">
            <a href={p.threadUrl} target="_blank" rel="noreferrer">
              <ExternalLink /> Open thread in Discord
            </a>
          </Button>
        ) : null}
        <span className="ml-auto flex flex-wrap gap-2">
          {isOpen && canEdit ? (
            <Button size="sm" variant="ghost" className="text-danger" onClick={() => setDialog("close")}>
              <Lock /> Close
            </Button>
          ) : null}
          {rights.canManage ? (
            <Button size="sm" variant="ghost" className="text-danger" onClick={() => setDialog("delete")}>
              <Trash2 /> Delete
            </Button>
          ) : null}
        </span>
      </div>

      {dialog === "edit" ? <EditPushDialog open onOpenChange={setDialogOpen("edit")} push={p} /> : null}
      {dialog === "transfer" ? <TransferContributionDialog open onOpenChange={setDialogOpen("transfer")} push={p} /> : null}
      <ConfirmDialog
        open={dialog === "close"}
        onOpenChange={setDialogOpen("close")}
        title={`Close push #${p.id}?`}
        description="The thread is archived and nobody can report to it. The data stays, and you can undo this."
        confirmLabel="Close push"
        onConfirm={async () => {
          await run(() => apiSend("POST", `${base}/pushes/${p.id}/close`));
        }}
      />
      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={setDialogOpen("delete")}
        danger
        title={`Delete push #${p.id}?`}
        description="This deletes the push and its Discord thread for good. You cannot undo it. Close the push instead to keep its data."
        confirmLabel="Delete for good"
        onConfirm={async () => {
          if ((await run(() => apiSend("DELETE", `${base}/pushes/${p.id}`)))?.ok) onDeleted();
        }}
      />
    </SheetContent>
  );
}
