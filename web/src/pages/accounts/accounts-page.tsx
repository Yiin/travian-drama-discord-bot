import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { BellRing, Link2, Loader2, MoreHorizontal, Pencil, Plus, Unlink, UserX, Users, X } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataTable } from "@/components/data-table";
import { MemberName } from "@/components/member-name";
import { MemberPicker, type MemberOption } from "@/components/member-picker";
import { PageHeader } from "@/components/page-header";
import { EmptyState, ErrorState } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input, Label } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAction } from "@/lib/actions";
import { apiSend, guildPath } from "@/lib/api";
import { useScope, type ScopeValue } from "@/lib/scope";
import { ChannelSelect } from "../setup/channel-select";
import { setupQuery } from "../setup/api";
import { accountsQuery, type Accounts } from "./api";

type Row = Accounts["players"][number];
type Users = Accounts["users"];

const ACCOUNT_LIST = "account-names";

/** Accounts (`/account`, `/sitter`): your link and sittings, every linked account, and who is not playing. */
export function AccountsPage() {
  const scope = useScope()!;
  const { data, error, refetch } = useQuery(accountsQuery(scope.guild.id));
  const admin = scope.hints?.isConfigAdmin ?? false;
  const [rename, setRename] = useState<string | null>(null);

  return (
    <>
      <PageHeader
        title="Accounts"
        description="Which game account each member plays, and who sits for whom."
        actions={admin ? <PostReminderButton scope={scope} /> : null}
      />
      {error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : !data ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-56" />
          <Skeleton className="h-56" />
        </div>
      ) : (
        <div className="grid gap-6">
          <datalist id={ACCOUNT_LIST}>
            {data.players.map((p) => (
              <option key={p.name} value={p.name} />
            ))}
          </datalist>
          <div className="grid gap-4 lg:grid-cols-2">
            <MyAccountCard scope={scope} data={data} />
            <LinkMemberCard scope={scope} />
          </div>
          <section className="grid gap-3">
            <h2 className="text-[15px] font-semibold">Linked accounts</h2>
            {data.players.length === 0 ? (
              <EmptyState icon={Users} title="No linked accounts yet">
                Link yours above. Members can also link from the reminder message in Discord.
              </EmptyState>
            ) : (
              <DataTable
                data={data.players}
                columns={columns(scope, data.users, admin, setRename)}
                getRowId={(p) => p.name}
                filterPlaceholder="Filter accounts or members"
                initialSort={[{ id: "name", desc: false }]}
                card={(row) => <AccountCard scope={scope} row={row.original} users={data.users} admin={admin} onRename={setRename} />}
              />
            )}
          </section>
          {data.notPlaying.length > 0 ? (
            <section className="grid gap-3">
              <h2 className="text-[15px] font-semibold">Not playing</h2>
              <p className="-mt-2 text-sm text-muted-foreground">These members said they do not play on this game server. Linking an account takes them off this list.</p>
              <ul className="flex flex-wrap gap-2">
                {data.notPlaying.map((id) => (
                  <li key={id} className="rounded-full border bg-card px-3 py-1.5 text-sm">
                    <MemberName member={data.users[id]} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {admin ? <RenameDialog scope={scope} name={rename} onClose={() => setRename(null)} /> : null}
        </div>
      )}
    </>
  );
}

function useGuildAction(scope: ScopeValue) {
  const run = useAction();
  const [busy, setBusy] = useState(false);
  const send = async (method: "PUT" | "POST" | "DELETE", path: string, body?: unknown) => {
    setBusy(true);
    const result = await run(() => apiSend(method, `${guildPath(scope.guild.id)}${path}`, body));
    setBusy(false);
    return result?.ok ?? false;
  };
  return { busy, send };
}

/** `/account link`, `/account unlink`, the Not playing button, and `/sitter set|del` for the viewer. */
function MyAccountCard({ scope, data }: { scope: ScopeValue; data: Accounts }) {
  const { me } = data;
  const { busy, send } = useGuildAction(scope);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [sitter, setSitter] = useState("");
  const showForm = !me.account || editing;

  const link = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim() && (await send("PUT", "/accounts/link", { name: name.trim() }))) {
      setName("");
      setEditing(false);
    }
  };
  const addSitting = async (e: React.FormEvent) => {
    e.preventDefault();
    const names = sitter.split(",").map((n) => n.trim()).filter(Boolean);
    if (names.length && (await send("POST", "/sitters", { names }))) setSitter("");
  };

  return (
    <Card>
      <CardHeader className="justify-between">
        <CardTitle>Your account</CardTitle>
        {me.notPlaying && !me.account ? <Badge tone="closed">Not playing</Badge> : null}
      </CardHeader>
      <CardContent className="grid gap-5">
        {me.account && !editing ? (
          <div className="flex flex-wrap items-center gap-3">
            <div className="grid min-w-0 flex-1 gap-0.5">
              <span className="text-xs text-muted-foreground">Linked to</span>
              <span className="truncate text-lg font-semibold">{me.account}</span>
            </div>
            <Button size="sm" variant="secondary" onClick={() => (setName(me.account ?? ""), setEditing(true))}>
              <Pencil /> Change
            </Button>
            <ConfirmDialog
              trigger={
                <Button size="sm" variant="ghost">
                  <Unlink /> Unlink
                </Button>
              }
              title={`Unlink ${me.account}?`}
              description="Requests and reports you make after this are not credited to an account until you link one again."
              confirmLabel="Unlink"
              danger
              onConfirm={() => send("DELETE", "/accounts/link")}
            />
          </div>
        ) : null}
        {showForm ? (
          <form onSubmit={link} className="grid gap-2">
            <Label htmlFor="my-account">{me.account ? "New account name" : "Which game account do you play?"}</Label>
            <div className="flex gap-2">
              <Input id="my-account" value={name} onChange={(e) => setName(e.target.value)} placeholder="In-game account name" list={ACCOUNT_LIST} autoComplete="off" maxLength={50} />
              <Button type="submit" variant="primary" disabled={busy || !name.trim()}>
                {busy ? <Loader2 className="animate-spin" /> : <Link2 />} Link
              </Button>
              {editing ? (
                <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                  Cancel
                </Button>
              ) : null}
            </div>
            {!me.account && !me.notPlaying ? (
              <Button type="button" variant="link" size="sm" className="justify-self-start text-muted-foreground" onClick={() => void send("POST", "/accounts/not-playing")}>
                <UserX /> I do not play on this game server
              </Button>
            ) : null}
          </form>
        ) : null}
        <div className="grid gap-2 border-t pt-4">
          <div className="grid gap-0.5">
            <span className="text-sm font-medium">Accounts you sit</span>
            <span className="text-xs text-muted-foreground">Game accounts you sit for. They show you as a sitter in the table below.</span>
          </div>
          {me.sitting.length ? (
            <ul className="flex flex-wrap gap-2">
              {me.sitting.map((n) => (
                <li key={n} className="inline-flex items-center gap-1 rounded-full border bg-secondary py-1 pr-1 pl-3 text-sm">
                  {n}
                  <button
                    type="button"
                    aria-label={`Stop sitting ${n}`}
                    disabled={busy}
                    onClick={() => void send("DELETE", "/sitters", { names: [n] })}
                    className="inline-flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors [@media(hover:hover)]:hover:bg-accent [@media(hover:hover)]:hover:text-foreground"
                  >
                    <X className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">None.</p>
          )}
          <form onSubmit={addSitting} className="flex gap-2">
            <Input value={sitter} onChange={(e) => setSitter(e.target.value)} placeholder="Names, comma separated" aria-label="Account to sit" list={ACCOUNT_LIST} autoComplete="off" />
            <Button type="submit" variant="secondary" disabled={busy || !sitter.trim()}>
              <Plus /> Add
            </Button>
          </form>
        </div>
      </CardContent>
    </Card>
  );
}

/** `/account link user:`: any member may link another member. */
function LinkMemberCard({ scope }: { scope: ScopeValue }) {
  const { busy, send } = useGuildAction(scope);
  const [member, setMember] = useState<MemberOption | null>(null);
  const [name, setName] = useState("");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!member || !name.trim()) return;
    if (await send("PUT", "/accounts/link", { name: name.trim(), userId: member.id })) {
      setMember(null);
      setName("");
    }
  };
  return (
    <Card className="self-start">
      <CardHeader>
        <CardTitle>Link another member</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="link-member">Member</Label>
            <MemberPicker id="link-member" value={member} onChange={(m) => (setMember(m), m?.account && !name && setName(m.account))} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="link-member-account">Game account</Label>
            <Input id="link-member-account" value={name} onChange={(e) => setName(e.target.value)} placeholder="In-game account name" list={ACCOUNT_LIST} autoComplete="off" maxLength={50} />
          </div>
          <Button type="submit" variant="secondary" className="justify-self-start" disabled={busy || !member || !name.trim()}>
            {busy ? <Loader2 className="animate-spin" /> : <Link2 />} Link member
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

const names = (ids: string[], users: Users) => ids.map((id) => users[id]?.displayName ?? "Former member").join(", ");

function columns(scope: ScopeValue, users: Users, admin: boolean, onRename: (name: string) => void): ColumnDef<Row, any>[] {
  return [
    { accessorKey: "name", header: "Account", cell: ({ getValue }) => <span className="font-medium">{getValue()}</span> },
    {
      id: "owners",
      header: "Members",
      accessorFn: (p) => names(p.owners, users),
      cell: ({ row }) => (
        <span className="flex flex-wrap gap-x-3 gap-y-1">
          {row.original.owners.map((id) => (
            <MemberName key={id} member={users[id]} />
          ))}
        </span>
      ),
    },
    {
      id: "sitters",
      header: "Sitters",
      accessorFn: (p) => names(p.sitters, users),
      cell: ({ getValue }) => getValue() || <span className="text-muted-foreground">None</span>,
    },
    {
      id: "actions",
      header: "",
      enableSorting: false,
      meta: { className: "w-12 text-right" },
      cell: ({ row }) => <RowMenu scope={scope} row={row.original} users={users} admin={admin} onRename={onRename} />,
    },
  ];
}

/** Phone layout of one linked account: name and menu on top, members and sitters below. */
function AccountCard({ scope, row, users, admin, onRename }: { scope: ScopeValue; row: Row; users: Users; admin: boolean; onRename: (name: string) => void }) {
  const sitters = names(row.sitters, users);
  return (
    <div className="grid gap-2 rounded-lg border bg-card p-3 text-sm shadow-card">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{row.name}</span>
        <RowMenu scope={scope} row={row} users={users} admin={admin} onRename={onRename} />
      </div>
      <span className="flex flex-wrap gap-x-3 gap-y-1">
        {row.owners.map((id) => (
          <MemberName key={id} member={users[id]} />
        ))}
      </span>
      {sitters ? <span className="text-xs text-muted-foreground">Sat by {sitters}</span> : null}
    </div>
  );
}

function RowMenu({ scope, row, users, admin, onRename }: { scope: ScopeValue; row: Row; users: Users; admin: boolean; onRename: (name: string) => void }) {
  const { send } = useGuildAction(scope);
  const [unlink, setUnlink] = useState<string | null>(null);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${row.name}`}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {admin ? (
            <>
              <DropdownMenuItem onSelect={() => onRename(row.name)}>
                <Pencil /> Rename account
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuLabel>Unlink a member</DropdownMenuLabel>
          {row.owners.map((id) => (
            <DropdownMenuItem key={id} onSelect={() => setUnlink(id)}>
              <Unlink /> {users[id]?.displayName ?? "Former member"}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={unlink !== null}
        onOpenChange={(open) => !open && setUnlink(null)}
        title={`Unlink ${unlink ? (users[unlink]?.displayName ?? "this member") : ""} from ${row.name}?`}
        description="Their requests and reports are not credited to an account until someone links one again."
        confirmLabel="Unlink"
        danger
        onConfirm={async () => {
          if (unlink) await send("DELETE", `/accounts/link?userId=${unlink}`);
        }}
      />
    </>
  );
}

/** `/account rename`: renames the link and every push record that names the old account. */
function RenameDialog({ scope, name, onClose }: { scope: ScopeValue; name: string | null; onClose: () => void }) {
  const { busy, send } = useGuildAction(scope);
  const [next, setNext] = useState("");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name && next.trim() && (await send("POST", "/accounts/rename", { old: name, new: next.trim() }))) {
      setNext("");
      onClose();
    }
  };
  return (
    <Dialog open={name !== null} onOpenChange={(open) => !open && (setNext(""), onClose())}>
      <DialogContent title={`Rename ${name ?? ""}`} description="Use this when a player renames their account in game. Links, push requests and push stats all move to the new name.">
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="rename-account">New name</Label>
            <Input id="rename-account" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="off" autoFocus maxLength={50} required />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !next.trim() || next.trim() === name}>
              {busy ? <Loader2 className="animate-spin" /> : null} Rename
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** `/account reminder`: posts the Link / Not playing message in a channel, replacing the old one. */
function PostReminderButton({ scope }: { scope: ScopeValue }) {
  const [open, setOpen] = useState(false);
  const setup = useQuery({ ...setupQuery(scope.guild.id), enabled: open });
  const { busy, send } = useGuildAction(scope);
  const [channel, setChannel] = useState("");
  const chosen = channel || setup.data?.accountReminderChannelId || "";
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await send("POST", "/accounts/reminder", chosen ? { channelId: chosen } : {})) setOpen(false);
  };
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)} className="max-sm:flex-1">
        <BellRing /> Post account reminder
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Post account reminder" description="Posts a message with Link account and Not playing buttons. It replaces the last reminder the bot posted.">
          <form onSubmit={submit} className="grid gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="reminder-channel">Channel</Label>
              {setup.data ? (
                <ChannelSelect id="reminder-channel" channels={setup.data.textChannels} categories={setup.data.categories} value={chosen} onChange={setChannel} />
              ) : setup.error ? (
                <p className="text-sm text-muted-foreground">The channel list needs Administrator, or both Manage Server and Manage Channels. The bot posts in the channel it used last time.</p>
              ) : (
                <Skeleton className="h-10" />
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={busy || (Boolean(setup.data) && !chosen)}>
                {busy ? <Loader2 className="animate-spin" /> : null} Post reminder
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
