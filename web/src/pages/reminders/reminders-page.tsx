import { useState } from "react";
import { queryOptions, useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { BellRing, Loader2, Lock, Plus, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { EmptyState, ErrorState } from "@/components/states";
import { TimeDisplay } from "@/components/time-display";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Input, Label } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAction } from "@/lib/actions";
import { ApiError, apiGet, apiSend, guildPath } from "@/lib/api";
import { useScope, type ScopeValue } from "@/lib/scope";
import { useServerTimezone } from "@/lib/server-timezone";
import { canRunSetup, setupQuery } from "../setup/api";
import { ChannelSelect } from "../setup/channel-select";
import { parseClock, serverToUtc, utcToServer } from "./clock";

interface Reminder {
  id: number;
  channelId: string;
  channelName: string | null;
  creatorId: string;
  text: string;
  intervalMinutes: number;
  intervalLabel: string;
  fromTime: string;
  toTime: string;
  createdAt: number;
  lastFiredAt: number | null;
  nextFireAt: number | null;
}

/** Key starts with `reminders`, so the SSE `["reminders"]` event refetches it. */
const remindersQuery = (g: string) =>
  queryOptions({
    queryKey: ["reminders", g],
    queryFn: () => apiGet<{ reminders: Reminder[] }>(`${guildPath(g)}/reminders`),
    retry: false,
  });

/** Reminders (`/reminder`, admins): repeating messages in a channel within a daily window. */
export function RemindersPage() {
  const scope = useScope()!;
  const timeZone = useServerTimezone(scope);
  // `/reminder` has the same gate as `/setup`; a member who fails it never sends the request.
  const allowed = canRunSetup(scope);
  const { data, error, refetch } = useQuery({ ...remindersQuery(scope.guild.id), enabled: allowed === true });
  const [adding, setAdding] = useState(false);
  const forbidden = allowed === false || (error instanceof ApiError && error.status === 403);
  const zone = timeZone ?? "UTC";

  return (
    <>
      <PageHeader
        title="Reminders"
        description={`Messages the bot repeats in a channel during a daily window. Times are server time (${zone}).`}
        actions={
          data ? (
            <Button size="sm" variant="primary" onClick={() => setAdding(true)} className="max-sm:flex-1">
              <Plus /> Add reminder
            </Button>
          ) : null
        }
      />
      {forbidden ? (
        <EmptyState icon={Lock} title="Reminders are for server admins">
          You need Administrator, or both Manage Server and Manage Channels, to see and change reminders.
        </EmptyState>
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : !data ? (
        <Skeleton className="h-48" />
      ) : data.reminders.length === 0 ? (
        <EmptyState icon={BellRing} title="No reminders yet">
          <p>Remind members to send troops, report attacks, or anything else, every few minutes during the hours you pick.</p>
          <Button size="sm" variant="primary" className="mt-4" onClick={() => setAdding(true)}>
            <Plus /> Add reminder
          </Button>
        </EmptyState>
      ) : (
        <DataTable
          data={data.reminders}
          columns={columns(scope, timeZone)}
          getRowId={(r) => String(r.id)}
          filterPlaceholder="Filter reminders"
          initialSort={[{ id: "next", desc: false }]}
          card={(row) => <ReminderCard scope={scope} reminder={row.original} timeZone={timeZone} />}
        />
      )}
      {data ? <AddReminderDialog scope={scope} open={adding} onOpenChange={setAdding} timeZone={timeZone} /> : null}
    </>
  );
}

const windowText = (r: Reminder, timeZone?: string) => `${utcToServer(r.fromTime, timeZone)} to ${utcToServer(r.toTime, timeZone)}`;

function columns(scope: ScopeValue, timeZone?: string): ColumnDef<Reminder, any>[] {
  return [
    { accessorKey: "id", header: "#", meta: { numeric: true, className: "w-12" } },
    { accessorKey: "text", header: "Message", cell: ({ getValue }) => <span className="line-clamp-2 max-w-md whitespace-pre-wrap">{getValue()}</span> },
    { id: "channel", header: "Channel", accessorFn: (r) => r.channelName ?? "", cell: ({ getValue }) => (getValue() ? `#${getValue()}` : <span className="text-muted-foreground">Deleted channel</span>) },
    { id: "every", header: "Every", accessorKey: "intervalMinutes", cell: ({ row }) => row.original.intervalLabel },
    {
      id: "window",
      header: "Window",
      accessorFn: (r) => windowText(r, timeZone),
      enableSorting: false,
      cell: ({ row }) => (
        <span className="grid">
          <span className="tabular-nums">{windowText(row.original, timeZone)}</span>
          {windowText(row.original, timeZone) !== `${row.original.fromTime} to ${row.original.toTime}` ? <span className="text-xs text-muted-foreground tabular-nums">{row.original.fromTime} to {row.original.toTime} UTC</span> : null}
        </span>
      ),
    },
    {
      id: "next",
      header: "Next",
      accessorFn: (r) => r.nextFireAt ?? Infinity,
      cell: ({ row }) => (row.original.nextFireAt ? <TimeDisplay at={row.original.nextFireAt} timeZone={timeZone} /> : <span className="text-muted-foreground">Not scheduled</span>),
    },
    {
      id: "actions",
      header: "",
      enableSorting: false,
      meta: { className: "w-12 text-right" },
      cell: ({ row }) => <DeleteReminder scope={scope} reminder={row.original} />,
    },
  ];
}

function ReminderCard({ scope, reminder: r, timeZone }: { scope: ScopeValue; reminder: Reminder; timeZone?: string }) {
  return (
    <div className="grid gap-2 rounded-lg border bg-card p-3 text-sm shadow-card">
      <div className="flex items-start justify-between gap-2">
        <p className="line-clamp-3 whitespace-pre-wrap">{r.text}</p>
        <DeleteReminder scope={scope} reminder={r} />
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>{r.channelName ? `#${r.channelName}` : "Deleted channel"}</span>
        <span>{r.intervalLabel}</span>
        <span className="tabular-nums">{windowText(r, timeZone)}</span>
        {r.nextFireAt ? (
          <span>
            Next <TimeDisplay at={r.nextFireAt} timeZone={timeZone} />
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** `/reminder delete`. */
function DeleteReminder({ scope, reminder }: { scope: ScopeValue; reminder: Reminder }) {
  const run = useAction();
  return (
    <ConfirmDialog
      trigger={
        <Button size="icon-sm" variant="ghost" aria-label={`Delete reminder ${reminder.id}`}>
          <Trash2 />
        </Button>
      }
      title={`Delete reminder #${reminder.id}?`}
      description={<span className="line-clamp-3 whitespace-pre-wrap">{reminder.text}</span>}
      confirmLabel="Delete"
      danger
      onConfirm={() => run(() => apiSend("DELETE", `${guildPath(scope.guild.id)}/reminders/${reminder.id}`))}
    />
  );
}

const EVERY = [5, 10, 15, 30, 60, 120, 240, 480, 720, 1440];

/** `/reminder add`: text, channel, every N minutes, and the window in server time (sent as UTC). */
function AddReminderDialog({ scope, open, onOpenChange, timeZone }: { scope: ScopeValue; open: boolean; onOpenChange: (open: boolean) => void; timeZone?: string }) {
  const run = useAction();
  const setup = useQuery({ ...setupQuery(scope.guild.id), enabled: open });
  const [text, setText] = useState("");
  const [channel, setChannel] = useState("");
  const [every, setEvery] = useState("60");
  const [from, setFrom] = useState("08:00");
  const [to, setTo] = useState("22:00");
  const [busy, setBusy] = useState(false);
  const minutes = Number(every);
  const everyOk = Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440;
  const valid = text.trim() && channel && everyOk && parseClock(from) !== null && parseClock(to) !== null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const fromUtc = serverToUtc(from, timeZone);
    const toUtc = serverToUtc(to, timeZone);
    if (!valid || !fromUtc || !toUtc) return;
    setBusy(true);
    const result = await run(() =>
      apiSend("POST", `${guildPath(scope.guild.id)}/reminders`, { text: text.trim(), channelId: channel, every: minutes, from: fromUtc, to: toUtc }),
    );
    setBusy(false);
    if (result?.ok) {
      setText("");
      onOpenChange(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Add reminder" description={`The bot posts the message every few minutes between the two times, in server time (${timeZone ?? "UTC"}).`}>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="reminder-text">Message</Label>
            <textarea
              id="reminder-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={2000}
              rows={3}
              required
              autoFocus
              className="min-h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25"
              placeholder="Report incoming attacks in #def-calls"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="reminder-channel-pick">Channel</Label>
            {setup.data ? (
              <ChannelSelect id="reminder-channel-pick" channels={setup.data.textChannels} categories={setup.data.categories} value={channel} onChange={setChannel} required />
            ) : setup.error ? (
              <ErrorState error={setup.error} />
            ) : (
              <Skeleton className="h-10" />
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="col-span-2 grid gap-1.5 sm:col-span-1">
              <Label htmlFor="reminder-every">Every (min)</Label>
              <Input id="reminder-every" value={every} onChange={(e) => setEvery(e.target.value)} inputMode="numeric" list="reminder-every-list" aria-invalid={!everyOk} required />
              <datalist id="reminder-every-list">
                {EVERY.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="reminder-from">From</Label>
              <Input id="reminder-from" type="time" value={from} onChange={(e) => setFrom(e.target.value)} required />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="reminder-to">To</Label>
              <Input id="reminder-to" type="time" value={to} onChange={(e) => setTo(e.target.value)} required />
            </div>
          </div>
          {timeZone && timeZone !== "UTC" && parseClock(from) !== null && parseClock(to) !== null ? (
            <p className="-mt-2 text-xs text-muted-foreground tabular-nums">
              Saved as {serverToUtc(from, timeZone)} to {serverToUtc(to, timeZone)} UTC. A window that ends before it starts runs overnight.
            </p>
          ) : (
            <p className="-mt-2 text-xs text-muted-foreground">A window that ends before it starts runs overnight.</p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !valid}>
              {busy ? <Loader2 className="animate-spin" /> : null} Add reminder
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
