import { useEffect, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronsUpDown, Loader2, X } from "lucide-react";
import { apiGet, guildPath } from "@/lib/api";
import { useScope } from "@/lib/scope";
import { cn } from "@/lib/utils";
import { Avatar } from "./ui/avatar";
import { Popover, PopoverAnchor, PopoverContent } from "./ui/popover";

/** One row of `G/members?q=`. */
export interface MemberOption {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  account: string | null;
}

function useDebounced<T>(value: T, ms: number): T {
  const [out, setOut] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setOut(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return out;
}

/**
 * Picks a server member, as Discord's user select does. Searches linked
 * account names first, then member names (`G/members?q=`). Used for "Sent by"
 * and "for" fields.
 */
export function MemberPicker({
  value,
  onChange,
  placeholder = "Search members",
  id,
  className,
}: {
  value: MemberOption | null;
  onChange: (member: MemberOption | null) => void;
  placeholder?: string;
  id?: string;
  className?: string;
}) {
  const scope = useScope();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const query = useDebounced(q.trim(), 200);
  const guildId = scope?.guild.id;
  const { data = [], isFetching } = useQuery({
    queryKey: ["members", guildId, query],
    queryFn: () => apiGet<MemberOption[]>(`${guildPath(guildId!)}/members?q=${encodeURIComponent(query)}`),
    enabled: Boolean(guildId && query),
    staleTime: 30_000,
  });
  const options = query ? data : [];

  const pick = (member: MemberOption) => {
    onChange(member);
    setQ("");
    setOpen(false);
  };

  if (value) {
    return (
      <div className={cn("flex h-10 items-center gap-2 rounded-md border border-input bg-background px-2", className)}>
        <Avatar src={value.avatarUrl} name={value.displayName} className="size-6 text-[10px]" />
        <span className="min-w-0 flex-1 truncate text-sm">
          {value.displayName}
          {value.account ? <span className="text-muted-foreground"> · {value.account}</span> : null}
        </span>
        <button
          type="button"
          onClick={() => onChange(null)}
          className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground [@media(hover:hover)]:hover:bg-accent [@media(hover:hover)]:hover:text-foreground"
          aria-label={`Clear ${value.displayName}`}
        >
          <X className="size-4" />
        </button>
      </div>
    );
  }

  return (
    <Popover open={open && q.trim().length > 0} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div className={cn("relative", className)}>
          <input
            id={id}
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={options[active] ? `${listId}-${active}` : undefined}
            value={q}
            placeholder={placeholder}
            autoComplete="off"
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
              setOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((i) => Math.min(i + 1, options.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((i) => Math.max(i - 1, 0));
              } else if (e.key === "Enter" && options[active]) {
                e.preventDefault();
                pick(options[active]);
              } else if (e.key === "Escape") setOpen(false);
            }}
            className="h-10 w-full rounded-md border border-input bg-background pr-9 pl-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25"
          />
          <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-muted-foreground">
            {isFetching ? <Loader2 className="size-4 animate-spin" /> : <ChevronsUpDown className="size-4" />}
          </span>
        </div>
      </PopoverAnchor>
      <PopoverContent
        className="w-[var(--radix-popover-trigger-width)] p-1"
        onOpenAutoFocus={(e) => e.preventDefault()}
        align="start"
      >
        <ul id={listId} role="listbox" className="max-h-64 overflow-y-auto">
          {options.length === 0 ? (
            <li className="px-2.5 py-2 text-sm text-muted-foreground">{isFetching ? "Searching…" : "No member matches."}</li>
          ) : (
            options.map((m, i) => (
              <li
                key={m.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(m)}
                className={cn("flex min-h-10 cursor-default items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm", i === active && "bg-accent")}
              >
                <Avatar src={m.avatarUrl} name={m.displayName} className="size-6 text-[10px]" />
                <span className="min-w-0 flex-1 truncate">{m.displayName}</span>
                {m.account ? <span className="truncate text-xs text-muted-foreground">{m.account}</span> : null}
              </li>
            ))
          )}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
