import { useEffect, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, MapPin, Pencil, UserPlus } from "lucide-react";
import { MemberPicker, type MemberOption } from "@/components/member-picker";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { parseAmount } from "@/lib/amount";
import { formatResources, formatTroops } from "@/lib/format";
import { useSession } from "@/lib/queries";
import { lookupQuery, usePageScope, usePeople } from "@/lib/requests";
import { cn } from "@/lib/utils";

/** Shared parts of the request pages (stack, def calls, pushes, scouts). */

export type Unit = "troops" | "resources";
export const formatAmount = (n: number, unit: Unit) => (unit === "troops" ? formatTroops(n) : formatResources(n));

/**
 * What the viewer may do, from the permission hints (`S/me`). Hints only hide
 * buttons; the server checks every action again.
 */
export function useRights() {
  const { scope } = usePageScope();
  const { data: session } = useSession();
  const hints = scope.hints;
  const myUserId = session?.id ?? null;
  const canManage = hints?.canManage ?? false;
  return {
    canRequest: hints?.canRequest ?? false,
    canManage,
    isConfigAdmin: hints?.isConfigAdmin ?? false,
    myUserId,
    /** The requester or a manager: edit, close. */
    canEdit: (requesterId: string) => canManage || requesterId === myUserId,
  };
}

/** `#41`: the stable id members see in Discord. */
export function RequestId({ id, prefix = "", className }: { id: number | string; prefix?: string; className?: string }) {
  return <span className={cn("font-mono text-xs text-muted-foreground tabular-nums", className)}>#{prefix}{id}</span>;
}

/** Avatar and name for a Discord member. */
export function Person({ userId, className, quiet }: { userId: string; className?: string; quiet?: boolean }) {
  const people = usePeople([userId]);
  const p = people.person(userId);
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", quiet && "text-muted-foreground", className)}>
      <Avatar src={p.avatarUrl} name={p.name} className="size-5 text-[9px]" />
      <span className="truncate">{p.name}</span>
    </span>
  );
}

/** Tabs for a status filter (Open, Landed, Closed). Arrow keys move between them. */
export function StatusTabs<T extends string>({
  value,
  onChange,
  tabs,
  label,
}: {
  value: T;
  onChange: (value: T) => void;
  tabs: { value: T; label: string; count?: number }[];
  label: string;
}) {
  const move = (dir: number) => {
    const i = tabs.findIndex((t) => t.value === value);
    const next = tabs[(i + dir + tabs.length) % tabs.length];
    onChange(next.value);
    requestAnimationFrame(() => document.getElementById(`tab-${next.value}`)?.focus());
  };
  return (
    <div role="tablist" aria-label={label} className="inline-flex max-w-full gap-1 overflow-x-auto rounded-lg bg-muted p-1">
      {tabs.map((t) => {
        const active = t.value === value;
        return (
          <button
            key={t.value}
            id={`tab-${t.value}`}
            role="tab"
            type="button"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(t.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") move(1);
              else if (e.key === "ArrowLeft") move(-1);
            }}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors",
              active ? "bg-background text-foreground shadow-card" : "text-muted-foreground [@media(hover:hover)]:hover:text-foreground",
            )}
          >
            {t.label}
            {t.count !== undefined ? (
              <span className={cn("rounded-full px-1.5 text-xs tabular-nums", active ? "bg-gold-soft text-primary-text" : "bg-background/60")}>{t.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  error,
  optional,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: React.ReactNode;
  error?: string | null;
  optional?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={htmlFor} className="flex items-baseline justify-between gap-2">
        <span>{label}</span>
        {optional ? <span className="text-xs font-normal text-muted-foreground">Optional</span> : null}
      </Label>
      {children}
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : hint ? (
        <div className="text-xs text-muted-foreground">{hint}</div>
      ) : null}
    </div>
  );
}

function useDebounced<T>(value: T, ms: number): T {
  const [out, setOut] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setOut(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return out;
}

const COORDS = /^\s*\(?\s*(-?\d{1,3})\s*[|,;\s]\s*(-?\d{1,3})\s*\)?\s*$/;

/** Coordinates as `12|-34` (also `12,-34`, `(12|-34)`), or null. */
export function parseCoordsText(text: string): { x: number; y: number } | null {
  const m = COORDS.exec(text.replace(/[\u200e\u200f\u202a-\u202e]/g, "").replace(/\u2212/g, "-"));
  return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
}

/** Coordinates input that shows the village at those coordinates as you type (`G/lookup`). */
export function CoordsField({ value, onChange, autoFocus }: { value: string; onChange: (value: string) => void; autoFocus?: boolean }) {
  const id = useId();
  const { guildId } = usePageScope();
  const coords = parseCoordsText(value);
  const q = useDebounced(coords ? `${coords.x}|${coords.y}` : "", 250);
  const { data, isFetching } = useQuery({ ...lookupQuery(guildId, q), enabled: q !== "" });
  const village = data?.kind === "village" && q === (coords ? `${coords.x}|${coords.y}` : "") ? data.village : undefined;
  const typed = value.trim() !== "";
  return (
    <Field
      label="Coordinates"
      htmlFor={id}
      error={typed && !coords ? "Type coordinates as x|y, for example 12|-34." : null}
      hint={
        !coords ? (
          "Paste from the game or type x|y."
        ) : isFetching || village === undefined ? (
          <span className="inline-flex items-center gap-1.5">
            <Loader2 className="size-3 animate-spin" /> Looking up the village…
          </span>
        ) : village ? (
          <span className="inline-flex min-w-0 items-center gap-1.5 text-foreground">
            <MapPin className="size-3 shrink-0 text-primary-text" />
            <span className="truncate">
              <span className="font-medium">{village.villageName}</span>
              <span className="text-muted-foreground">
                {" "}
                · {village.playerName}
                {village.allianceName ? ` · ${village.allianceName}` : ""}
              </span>
            </span>
          </span>
        ) : (
          "No village at these coordinates on the map data."
        )
      }
    >
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="12|-34"
        inputMode="text"
        autoComplete="off"
        autoFocus={autoFocus}
        aria-invalid={typed && !coords ? true : undefined}
        className="font-mono"
      />
    </Field>
  );
}

/**
 * Amount input that accepts `1,200`, `1.2k` or `500k`, shows the number it
 * read, and offers the rest of the request as one tap.
 */
export function AmountField({
  label,
  value,
  onChange,
  unit,
  remaining,
  allowZero,
  autoFocus,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  unit: Unit;
  /** Shows a "Fill the rest" button when above 0. */
  remaining?: number;
  allowZero?: boolean;
  autoFocus?: boolean;
  hint?: React.ReactNode;
}) {
  const id = useId();
  const amount = parseAmount(value);
  const typed = value.trim() !== "";
  const bad = typed && (amount === null || (!allowZero && amount < 1));
  return (
    <Field
      label={label}
      htmlFor={id}
      error={bad ? `Enter a whole number${allowZero ? "" : " of at least 1"}, like 1,200 or 1.2k.` : null}
      hint={typed && amount !== null ? <span className="tabular-nums">= {formatTroops(amount)} {unit}</span> : hint}
    >
      <div className="flex gap-2">
        <Input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          inputMode="decimal"
          autoComplete="off"
          autoFocus={autoFocus}
          placeholder={unit === "troops" ? "1,200" : "500k"}
          aria-invalid={bad || undefined}
          className="tabular-nums"
        />
        {remaining !== undefined && remaining > 0 ? (
          <Button type="button" variant="outline" className="shrink-0" onClick={() => onChange(String(remaining))}>
            Rest: {formatAmount(remaining, unit)}
          </Button>
        ) : null}
      </div>
    </Field>
  );
}

/** Sent over needed with the numbers, as the Discord cards show it. */
export function ProgressLine({ sent, needed, unit, className }: { sent: number; needed: number | null; unit: Unit; className?: string }) {
  return (
    <div className={cn("grid gap-1.5", className)}>
      <div className="flex items-baseline justify-between gap-2 text-sm tabular-nums">
        <span>
          <span className="font-semibold">{formatAmount(sent, unit)}</span>
          {needed ? <span className="text-muted-foreground"> / {formatAmount(needed, unit)}</span> : <span className="text-muted-foreground"> {unit} sent</span>}
        </span>
        {needed ? <span className="text-xs text-muted-foreground">{Math.min(100, Math.floor((sent / needed) * 100))}%</span> : null}
      </div>
      {needed ? <Progress sent={sent} needed={needed} label={`${formatAmount(sent, unit)} of ${formatAmount(needed, unit)} ${unit}`} /> : null}
    </div>
  );
}

/**
 * The report form every request shares (the Discord report modals): an amount,
 * plus "Sent for someone else" to credit another member.
 */
export function ReportForm({
  unit,
  remaining,
  submitLabel,
  onSubmit,
  autoFocus,
  className,
}: {
  unit: Unit;
  remaining?: number;
  submitLabel: string;
  onSubmit: (amount: number, forUserId?: string) => Promise<boolean>;
  autoFocus?: boolean;
  className?: string;
}) {
  const [value, setValue] = useState("");
  const [forOther, setForOther] = useState(false);
  const [member, setMember] = useState<MemberOption | null>(null);
  const [busy, setBusy] = useState(false);
  const amount = parseAmount(value);
  const ready = amount !== null && amount >= 1 && (!forOther || member !== null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    try {
      if (await onSubmit(amount, forOther ? member?.id : undefined)) {
        setValue("");
        setMember(null);
        setForOther(false);
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className={cn("grid gap-3", className)}>
      <AmountField label={unit === "troops" ? "Troops sent" : "Resources sent"} value={value} onChange={setValue} unit={unit} remaining={remaining} autoFocus={autoFocus} />
      {forOther ? (
        <Field label="Sent by">
          <MemberPicker value={member} onChange={setMember} placeholder="Search members or accounts" />
        </Field>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" variant={forOther ? "secondary" : "ghost"} size="sm" onClick={() => setForOther((v) => !v)} aria-pressed={forOther}>
          <UserPlus /> Sent for someone else
        </Button>
        <Button type="submit" variant="primary" disabled={!ready || busy}>
          {busy ? <Loader2 className="animate-spin" /> : null}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

/** Loading rows for a list page. */
export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="grid gap-2" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-20 rounded-lg" />
      ))}
    </div>
  );
}

/** Opens a page's "new request" dialog once when the URL has `?new=1`, then drops the flag. */
export function useNewRequestFlag(flag: boolean | undefined, open: () => void, clear: () => void) {
  useEffect(() => {
    if (!flag) return;
    open();
    clear();
    // Run once per flag change only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flag]);
}

/**
 * Who sent what, largest first. Rows the viewer may change get an inline
 * editor for the total (own account, or any with `manage`).
 */
export function ContributionList({
  rows,
  unit,
  canEdit,
  onSave,
  empty = "Nobody has reported yet.",
}: {
  rows: { account: string; amount: number }[];
  unit: Unit;
  canEdit: (account: string) => boolean;
  onSave: (account: string, amount: number) => Promise<boolean>;
  empty?: string;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  const sorted = [...rows].sort((a, b) => b.amount - a.amount);
  const top = sorted[0]?.amount || 1;
  return (
    <ul className="grid gap-1">
      {sorted.map((row) =>
        editing === row.account ? (
          <li key={row.account}>
            <ContributionEditor row={row} unit={unit} onCancel={() => setEditing(null)} onSave={async (n) => (await onSave(row.account, n)) && (setEditing(null), true)} />
          </li>
        ) : (
          <li key={row.account} className="group relative flex min-h-9 items-center gap-3 overflow-hidden rounded-md px-2 text-sm">
            <span aria-hidden className="absolute inset-y-1 left-0 rounded-md bg-primary/40" style={{ width: `${Math.max(4, (row.amount / top) * 100)}%` }} />
            <span className="relative min-w-0 flex-1 truncate font-medium">{row.account}</span>
            <span className="relative tabular-nums">{formatAmount(row.amount, unit)}</span>
            {canEdit(row.account) ? (
              <Button size="icon-sm" variant="ghost" className="relative -mr-1 size-7" aria-label={`Change ${row.account}'s total`} onClick={() => setEditing(row.account)}>
                <Pencil />
              </Button>
            ) : null}
          </li>
        ),
      )}
    </ul>
  );
}

function ContributionEditor({
  row,
  unit,
  onSave,
  onCancel,
}: {
  row: { account: string; amount: number };
  unit: Unit;
  onSave: (amount: number) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(String(row.amount));
  const [busy, setBusy] = useState(false);
  const amount = parseAmount(value);
  return (
    <form
      className="flex items-center gap-2 rounded-md bg-muted/60 p-1.5"
      onSubmit={async (e) => {
        e.preventDefault();
        if (amount === null || busy) return;
        setBusy(true);
        try {
          await onSave(amount);
        } finally {
          setBusy(false);
        }
      }}
      onKeyDown={(e) => e.key === "Escape" && onCancel()}
    >
      <span className="min-w-0 flex-1 truncate pl-1 text-sm font-medium">{row.account}</span>
      <Input
        aria-label={`New total for ${row.account} (${unit})`}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        inputMode="decimal"
        autoFocus
        className="h-8 w-28 tabular-nums"
        aria-invalid={amount === null || undefined}
      />
      <Button type="submit" size="sm" variant="primary" disabled={amount === null || busy}>
        Save
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
    </form>
  );
}
