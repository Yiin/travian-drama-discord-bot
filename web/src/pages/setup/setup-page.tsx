import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Loader2, Lock, Plus } from "lucide-react";
import { DiscordText } from "@/components/discord-text";
import { PageHeader } from "@/components/page-header";
import { EmptyState, ErrorState } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { useAction } from "@/lib/actions";
import { ApiError, apiSend, guildPath } from "@/lib/api";
import { useScope, type ScopeValue } from "@/lib/scope";
import { canRunSetup, permissionsQuery, setupQuery, type SetupData } from "./api";
import { PermissionsCard } from "./permissions-card";
import { Check, ScopeCard } from "./scope-card";

/**
 * Setup (`/setup`, `/permissions`): game server, time zone, each confed's
 * channels and scout role, confeds, and the permission role lists. Members
 * without setup rights see the permission lists read-only.
 */
export function SetupPage() {
  const scope = useScope()!;
  const g = scope.guild.id;
  // Ask `/me` first: a member who cannot run setup never sends the admin-only request.
  const allowed = canRunSetup(scope);
  const setup = useQuery({ ...setupQuery(g), enabled: allowed === true });
  const permissions = useQuery(permissionsQuery(g));
  const forbidden = allowed === false || (setup.error instanceof ApiError && setup.error.status === 403);
  const canEditPermissions = scope.hints?.isAdministrator ?? false;

  return (
    <>
      <PageHeader title="Setup" description="Game server, channels, confeds and who may do what." />
      {forbidden ? (
        <div className="grid gap-4">
          <EmptyState icon={Lock} title="Setup is for server admins">
            You need Administrator, or both Manage Server and Manage Channels, to change the game server, channels and confeds.
          </EmptyState>
          {permissions.data ? <PermissionsCard scope={scope} data={permissions.data} roles={[]} canEdit={false} /> : null}
        </div>
      ) : setup.error ? (
        <ErrorState error={setup.error} onRetry={() => void setup.refetch()} />
      ) : !setup.data ? (
        <div className="grid gap-4">
          <Skeleton className="h-40" />
          <Skeleton className="h-72" />
        </div>
      ) : (
        <div className="grid gap-4">
          <ServerCard scope={scope} data={setup.data} />
          <ScopeCard scope={scope} view={setup.data.main} data={setup.data} removable={false} />
          {setup.data.confeds.map((view) => (
            <ScopeCard key={view.id} scope={scope} view={view} data={setup.data} removable />
          ))}
          <AddConfedCard scope={scope} data={setup.data} />
          {permissions.data ? (
            <PermissionsCard scope={scope} data={permissions.data} roles={setup.data.roles} canEdit={canEditPermissions} />
          ) : (
            <Skeleton className="h-40" />
          )}
        </div>
      )}
    </>
  );
}

let zones: string[] | undefined;
function timeZones(): string[] {
  zones ??= typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return zones;
}

/** `/setup server` and `/setup timezone`: both guild-wide, saved on submit. */
function ServerCard({ scope, data }: { scope: ScopeValue; data: SetupData }) {
  const run = useAction();
  const base = guildPath(scope.guild.id);
  const [key, setKey] = useState(data.serverKey ?? "");
  const [zone, setZone] = useState(data.serverTimezone ?? "");
  const [busy, setBusy] = useState<"server" | "zone" | null>(null);
  const mine = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const save = async (what: "server" | "zone", path: string, body: object) => {
    setBusy(what);
    await run(() => apiSend("PUT", `${base}${path}`, body));
    setBusy(null);
  };
  const saveZone = (value: string) => {
    setZone(value);
    void save("zone", "/setup/timezone", { value });
  };

  return (
    <Card>
      <CardHeader className="flex-wrap justify-between">
        <CardTitle>Game server</CardTitle>
        <ul className="flex flex-wrap gap-x-4 gap-y-1">
          <Check ok={Boolean(data.serverKey)}>Server</Check>
          <Check ok={Boolean(data.serverTimezone)}>Time zone</Check>
        </ul>
      </CardHeader>
      <CardContent className="grid gap-5 md:grid-cols-2">
        <form
          className="grid content-start gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (key.trim()) void save("server", "/setup/server", { key: key.trim() });
          }}
        >
          <Label htmlFor="setup-server">Server key</Label>
          <div className="flex gap-2">
            <Input
              id="setup-server"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="ts31.x3.europe"
              list="setup-known-servers"
              autoComplete="off"
              spellCheck={false}
              className="font-mono"
            />
            <datalist id="setup-known-servers">
              {data.knownServers.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
            <Button type="submit" variant="secondary" disabled={busy !== null || !key.trim() || key.trim() === data.serverKey}>
              {busy === "server" ? <Loader2 className="animate-spin" /> : null} Save
            </Button>
          </div>
          <span className="text-xs text-muted-foreground">The part before .travian.com. A full game link works too. Saving downloads the map.</span>
          {data.unreachableWarning ? (
            <div role="alert" className="mt-1 flex gap-2 rounded-md bg-gold-soft p-2.5 text-sm">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-primary-text" />
              <DiscordText text={data.unreachableWarning} />
            </div>
          ) : null}
        </form>
        <form
          className="grid content-start gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (zone.trim()) saveZone(zone.trim());
          }}
        >
          <Label htmlFor="setup-timezone">Server time zone</Label>
          <div className="flex gap-2">
            <Input
              id="setup-timezone"
              value={zone}
              onChange={(e) => setZone(e.target.value)}
              placeholder="Europe/London"
              list="setup-timezones"
              autoComplete="off"
              spellCheck={false}
            />
            <datalist id="setup-timezones">
              {timeZones().map((z) => (
                <option key={z} value={z} />
              ))}
            </datalist>
            <Button type="submit" variant="secondary" disabled={busy !== null || !zone.trim() || zone.trim() === data.serverTimezone}>
              {busy === "zone" ? <Loader2 className="animate-spin" /> : null} Save
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>Landing times and reminders show in this zone.</span>
            {mine && mine !== data.serverTimezone ? (
              <button type="button" disabled={busy !== null} className="font-medium text-foreground underline-offset-2 hover:underline" onClick={() => saveZone(mine)}>
                Use mine ({mine})
              </button>
            ) : null}
            {data.serverTimezone ? (
              <button type="button" disabled={busy !== null} className="font-medium text-foreground underline-offset-2 hover:underline" onClick={() => saveZone("")}>
                Clear
              </button>
            ) : null}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/** `/setup confed add`: bind a new confed to a category no confed uses yet. */
function AddConfedCard({ scope, data }: { scope: ScopeValue; data: SetupData }) {
  const run = useAction();
  const free = data.categories.filter((c) => c.takenByConfedId === null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [busy, setBusy] = useState(false);
  const valid = name.trim() && category;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    const result = await run(() => apiSend("POST", `${guildPath(scope.guild.id)}/confeds`, { name: name.trim(), categoryId: category }));
    setBusy(false);
    if (result?.ok) {
      setName("");
      setCategory("");
    }
  };

  return (
    <Card>
      <CardHeader className="pb-1">
        <CardTitle>Add a confed</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        <p className="text-sm text-muted-foreground">
          Run more than one confederation on this server. Pick a Discord category: every channel in it, and every thread in those channels, belongs to the new confed with its own requests, stats and history.
        </p>
        {free.length === 0 ? (
          <p className="text-sm text-muted-foreground">Every category already has a confed. Create a category in Discord first.</p>
        ) : (
          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <div className="grid gap-1.5">
              <Label htmlFor="confed-name">Name</Label>
              <Input id="confed-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="BBCTM" autoComplete="off" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="confed-category">Category</Label>
              <NativeSelect id="confed-category" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="" disabled>
                  Pick a category
                </option>
                {free.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <Button type="submit" variant="primary" disabled={!valid || busy}>
              {busy ? <Loader2 className="animate-spin" /> : <Plus />} Add confed
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
