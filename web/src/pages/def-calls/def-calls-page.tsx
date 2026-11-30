import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, ExternalLink, Lock, Plus, Shield } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PageHeader } from "@/components/page-header";
import { ContributionList, ListSkeleton, Person, ProgressLine, ReportForm, RequestId, StatusTabs, useNewRequestFlag, useRights } from "@/components/request-kit";
import { EmptyState, ErrorState } from "@/components/states";
import { Countdown, TimeDisplay } from "@/components/time-display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { VillageChip } from "@/components/village-chip";
import { useAction } from "@/lib/actions";
import { apiSend } from "@/lib/api";
import { formatCoords, formatTroops } from "@/lib/format";
import { defCallsQuery, fromUnix, toVillage, usePageScope, usePeople, useServerKey, type DefCall, type DefCallStatus } from "@/lib/requests";
import { formatRelative, useNow } from "@/lib/time";
import { cn } from "@/lib/utils";
import { NewDefCallDialog } from "./def-call-dialog";

const TONE = { open: "open", landed: "closed", closed: "closed" } as const;
const URGENT_MS = 10 * 60_000;

/** Def calls (`/def`): incoming attacks, one thread each in Discord. */
export function DefCallsPage({ openNew, onNewHandled }: { openNew?: boolean; onNewHandled: () => void }) {
  const { guildId, confed } = usePageScope();
  const rights = useRights();
  const [status, setStatus] = useState<DefCallStatus>("open");
  const [newOpen, setNewOpen] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  useNewRequestFlag(openNew, () => setNewOpen(true), onNewHandled);

  const open = useQuery(defCallsQuery(guildId, confed, "open"));
  const landed = useQuery(defCallsQuery(guildId, confed, "landed"));
  const closed = useQuery(defCallsQuery(guildId, confed, "closed"));
  const current = { open, landed, closed }[status];
  const rows = [...(current.data ?? [])].sort((a, b) => (status === "open" ? a.landingAt - b.landingAt : b.landingAt - a.landingAt));
  const all = [...(open.data ?? []), ...(landed.data ?? []), ...(closed.data ?? [])];
  const call = all.find((c) => c.id === selected) ?? null;

  return (
    <>
      <PageHeader
        title="Def calls"
        description="Incoming attacks that need defense. Soonest landing first."
        actions={
          rights.canRequest ? (
            <Button size="sm" variant="primary" className="h-9 max-sm:flex-1 sm:h-8" onClick={() => setNewOpen(true)}>
              <Plus /> Call def
            </Button>
          ) : null
        }
      />
      <div className="mb-4">
        <StatusTabs
          label="Def call status"
          value={status}
          onChange={setStatus}
          tabs={[
            { value: "open", label: "Open", count: open.data?.length },
            { value: "landed", label: "Landed", count: landed.data?.length },
            { value: "closed", label: "Closed", count: closed.data?.length },
          ]}
        />
      </div>
      <div role="tabpanel" aria-labelledby={`tab-${status}`}>
        {current.error ? (
          <ErrorState error={current.error} onRetry={() => void current.refetch()} />
        ) : current.isPending ? (
          <ListSkeleton rows={3} />
        ) : rows.length === 0 ? (
          <EmptyState icon={Shield} title={status === "open" ? "No open def calls" : status === "landed" ? "No landed calls" : "No closed calls"}>
            {status === "open" ? (rights.canRequest ? "Call def when an attack is on its way." : "Nothing is incoming right now.") : null}
          </EmptyState>
        ) : (
          <ul className="grid gap-2">
            {rows.map((c) => (
              <li key={c.id}>
                <DefCallRow call={c} onOpen={() => setSelected(c.id)} />
              </li>
            ))}
          </ul>
        )}
      </div>
      <Sheet open={call !== null} onOpenChange={(o) => !o && setSelected(null)}>
        {call ? <DefCallSheet call={call} /> : null}
      </Sheet>
      <NewDefCallDialog open={newOpen} onOpenChange={setNewOpen} />
    </>
  );
}

function DefCallRow({ call: c, onOpen }: { call: DefCall; onOpen: () => void }) {
  const serverKey = useServerKey();
  const now = useNow();
  const landing = fromUnix(c.landingAt);
  const urgent = c.status === "open" && landing - now < URGENT_MS && landing > now;
  return (
    <article
      className={cn(
        "relative grid gap-3 rounded-lg border bg-card p-3 shadow-card transition-colors sm:grid-cols-[minmax(0,1fr)_12rem_auto] sm:items-center sm:gap-4 sm:p-4",
        urgent && "border-danger/40",
        "[@media(hover:hover)]:hover:border-ring/50",
      )}
    >
      <div className="grid min-w-0 gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <VillageChip village={toVillage(c, serverKey)} className="relative z-10" />
          <RequestId id={c.id} />
          {c.status !== "open" ? <Badge tone={TONE[c.status]}>{c.status === "landed" ? "Landed" : "Closed"}</Badge> : null}
        </div>
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm">
          <span className="text-muted-foreground">Lands</span>
          <TimeDisplay at={landing} style="time" className="relative z-10 font-medium" />
          {c.status === "open" ? <Countdown at={landing} className="text-sm" /> : null}
        </div>
        {c.note ? <p className="truncate text-sm text-muted-foreground">{c.note}</p> : null}
      </div>
      <ProgressLine sent={c.troopsSent} needed={c.limit} unit="troops" />
      <button type="button" onClick={onOpen} className="inline-flex items-center justify-end gap-1 text-sm font-medium text-primary-text after:absolute after:inset-0 after:rounded-lg">
        <span className="sm:sr-only">Details</span>
        <span className="sr-only"> for def call #{c.id} at {formatCoords(c.x, c.y)}</span>
        <ChevronRight className="size-4" />
      </button>
    </article>
  );
}

function DefCallSheet({ call: c }: { call: DefCall }) {
  const { base } = usePageScope();
  const rights = useRights();
  const people = usePeople();
  const serverKey = useServerKey();
  const run = useAction();
  const now = useNow();
  const [closing, setClosing] = useState(false);
  const landing = fromUnix(c.landingAt);
  const remaining = c.limit ? Math.max(0, c.limit - c.troopsSent) : undefined;
  const isMine = (account: string) => account.toLowerCase() === people.myAccount?.toLowerCase();

  return (
    <SheetContent
      title={
        <span className="flex items-center gap-2">
          Def call <RequestId id={c.id} className="text-sm" />
          <Badge tone={TONE[c.status]}>{c.status === "open" ? "Open" : c.status === "landed" ? "Landed" : "Closed"}</Badge>
        </span>
      }
      description={<VillageChip village={toVillage(c, serverKey)} className="mt-1" />}
    >
      <section className="grid gap-3 rounded-lg border bg-card p-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-sm text-muted-foreground">Lands</span>
          <span className="flex items-baseline gap-2">
            <TimeDisplay at={landing} className="font-medium" />
            {c.status === "open" ? <Countdown at={landing} className="text-sm" /> : null}
          </span>
        </div>
        <ProgressLine sent={c.troopsSent} needed={c.limit} unit="troops" />
        {c.note ? <p className="text-sm break-words">{c.note}</p> : null}
        <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          Called by <Person userId={c.requesterId} quiet /> ({c.requesterAccount}) · {formatRelative(c.createdAt, now)}
        </p>
      </section>

      {c.status !== "closed" ? (
        <section className="grid gap-2">
          <h3 className="text-sm font-medium">Report troops sent</h3>
          <ReportForm
            unit="troops"
            remaining={remaining}
            submitLabel="Report sent"
            onSubmit={async (troops, forUserId) => (await run(() => apiSend("POST", `${base}/def-calls/${c.id}/sent`, { troops, forUserId })))?.ok ?? false}
          />
        </section>
      ) : null}

      <section className="grid gap-2">
        <h3 className="flex items-baseline justify-between text-sm font-medium">
          Sent so far <span className="text-xs font-normal text-muted-foreground tabular-nums">{formatTroops(c.troopsSent)} troops</span>
        </h3>
        <ContributionList
          rows={c.contributors.map((x) => ({ account: x.accountName, amount: x.troops }))}
          unit="troops"
          canEdit={(account) => rights.canManage || isMine(account)}
          onSave={async (account, troops) => {
            const forUserId = isMine(account) ? undefined : people.ownersOf(account)[0];
            return (await run(() => apiSend("PUT", `${base}/def-calls/${c.id}/contributions`, { troops, forUserId })))?.ok ?? false;
          }}
        />
      </section>

      <div className="flex flex-wrap gap-2 border-t pt-4">
        {c.threadUrl ? (
          <Button asChild size="sm" variant="outline">
            <a href={c.threadUrl} target="_blank" rel="noreferrer">
              <ExternalLink /> Open thread in Discord
            </a>
          </Button>
        ) : null}
        {c.status !== "closed" && rights.canEdit(c.requesterId) ? (
          <Button size="sm" variant="ghost" className="ml-auto text-danger" onClick={() => setClosing(true)}>
            <Lock /> Close call
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        open={closing}
        onOpenChange={setClosing}
        title={`Close def call #${c.id}?`}
        description="The thread is archived and nobody can report to it. The data stays, and you can undo this."
        confirmLabel="Close call"
        onConfirm={async () => {
          await run(() => apiSend("POST", `${base}/def-calls/${c.id}/close`));
        }}
      />
    </SheetContent>
  );
}
