import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, FileCheck2, Footprints, Plus, Telescope } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { ListSkeleton, Person, StatusTabs, useNewRequestFlag, useRights } from "@/components/request-kit";
import { EmptyState, ErrorState } from "@/components/states";
import { Countdown, TimeDisplay } from "@/components/time-display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { VillageChip } from "@/components/village-chip";
import { fromUnix, scoutsQuery, toVillage, usePageScope, useServerKey, type Scout, type ScoutStatus } from "@/lib/requests";
import { formatRelative, useNow } from "@/lib/time";
import { GoingDialog, NewScoutDialog, ResultDialog } from "./scout-dialogs";

const DONE_DAYS = 14;

/** Scouts (`/scout`): villages to scout, who is going, and the reports. */
export function ScoutPage({ openNew, onNewHandled }: { openNew?: boolean; onNewHandled: () => void }) {
  const { guildId, confed } = usePageScope();
  const rights = useRights();
  const now = useNow();
  const [status, setStatus] = useState<ScoutStatus>("open");
  const [newOpen, setNewOpen] = useState(false);
  useNewRequestFlag(openNew, () => setNewOpen(true), onNewHandled);

  const open = useQuery(scoutsQuery(guildId, confed, "open"));
  const done = useQuery(scoutsQuery(guildId, confed, "done"));
  const recentDone = (done.data ?? []).filter((s) => now - (s.doneAt ?? s.createdAt) < DONE_DAYS * 86_400_000);
  const current = status === "open" ? open : done;
  const rows = status === "open" ? (open.data ?? []) : recentDone;

  return (
    <>
      <PageHeader
        title="Scouts"
        description="Villages to scout, who is going, and the reports."
        actions={
          rights.canRequest ? (
            <Button size="sm" variant="primary" className="h-9 max-sm:flex-1 sm:h-8" onClick={() => setNewOpen(true)}>
              <Plus /> Request scout
            </Button>
          ) : null
        }
      />
      <div className="mb-4">
        <StatusTabs
          label="Scout status"
          value={status}
          onChange={setStatus}
          tabs={[
            { value: "open", label: "Open", count: open.data?.length },
            { value: "done", label: `Done, last ${DONE_DAYS} days`, count: done.data ? recentDone.length : undefined },
          ]}
        />
      </div>
      <div role="tabpanel" aria-labelledby={`tab-${status}`}>
        {current.error ? (
          <ErrorState error={current.error} onRetry={() => void current.refetch()} />
        ) : current.isPending ? (
          <ListSkeleton rows={3} />
        ) : rows.length === 0 ? (
          <EmptyState icon={Telescope} title={status === "open" ? "No open scout requests" : "No scouts done lately"}>
            {status === "open" && rights.canRequest ? "Request a scout when you need eyes on a village." : null}
          </EmptyState>
        ) : (
          <ul className="grid gap-2 lg:grid-cols-2">
            {rows.map((s) => (
              <li key={s.id} className="grid">
                <ScoutCard scout={s} />
              </li>
            ))}
          </ul>
        )}
      </div>
      <NewScoutDialog open={newOpen} onOpenChange={setNewOpen} />
    </>
  );
}

function ScoutCard({ scout: s }: { scout: Scout }) {
  const serverKey = useServerKey();
  const { myUserId } = useRights();
  const now = useNow();
  const [dialog, setDialog] = useState<"going" | "result" | null>(null);
  const mine = s.going.find((g) => g.userId === myUserId);
  const isOpen = s.status === "open";
  const going = [...s.going].sort((a, b) => (a.arrivalAt ?? Infinity) - (b.arrivalAt ?? Infinity));

  return (
    <article className="grid content-start gap-3 rounded-lg border bg-card p-3 shadow-card sm:p-4">
      <header className="grid gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <VillageChip village={toVillage(s, serverKey)} />
          <span className="font-mono text-xs text-muted-foreground">{s.label}</span>
          {isOpen ? null : <Badge tone="done">Done</Badge>}
        </div>
        <p className="text-sm break-words">{s.note}</p>
        <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          Asked by <Person userId={s.requesterId} quiet /> · {formatRelative(s.createdAt, now)}
          {s.doneAt ? <> · done {formatRelative(s.doneAt, now)}</> : null}
        </p>
      </header>

      <section aria-label="Who is going" className="grid gap-1">
        {going.length === 0 ? (
          <p className="text-sm text-muted-foreground">{isOpen ? "Nobody is going yet." : "Nobody said they were going."}</p>
        ) : (
          <ul className="grid gap-1">
            {going.map((g) => (
              <li key={g.userId} className="flex min-h-8 flex-wrap items-center justify-between gap-x-3 rounded-md bg-muted/50 px-2 py-1 text-sm">
                <span className="flex min-w-0 items-center gap-1.5">
                  <Footprints className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="truncate font-medium">{g.displayName}</span>
                  {g.userId === myUserId ? <span className="text-xs text-muted-foreground">(you)</span> : null}
                </span>
                {g.arrivalAt ? (
                  <span className="flex items-baseline gap-2">
                    <TimeDisplay at={fromUnix(g.arrivalAt)} style="time" className="tabular-nums" />
                    {isOpen ? <Countdown at={fromUnix(g.arrivalAt)} className="text-xs" /> : null}
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground" title="This time could not be read, so there is no reminder.">
                    “{g.rawTime}”
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <footer className="mt-auto flex flex-wrap gap-2">
        {isOpen ? (
          <>
            <Button size="sm" variant={mine ? "outline" : "primary"} onClick={() => setDialog("going")}>
              <Footprints /> {mine ? "Change my time" : "I'm going"}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDialog("result")}>
              <FileCheck2 /> Post result
            </Button>
          </>
        ) : s.reportUrl ? (
          <Button asChild size="sm" variant="outline">
            <a href={s.reportUrl} target="_blank" rel="noreferrer">
              <ExternalLink /> Open report
            </a>
          </Button>
        ) : (
          <p className="text-xs text-muted-foreground">Closed when the scouts landed. No report was posted.</p>
        )}
      </footer>
      {dialog === "going" ? <GoingDialog open onOpenChange={(o) => !o && setDialog(null)} scout={s} current={mine?.rawTime} /> : null}
      {dialog === "result" ? <ResultDialog open onOpenChange={(o) => !o && setDialog(null)} scout={s} /> : null}
    </article>
  );
}
