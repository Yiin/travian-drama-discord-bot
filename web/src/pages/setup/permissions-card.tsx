import { useState } from "react";
import { Lock, X } from "lucide-react";
import { DiscordText } from "@/components/discord-text";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/native-select";
import { useAction } from "@/lib/actions";
import { apiSend, guildPath } from "@/lib/api";
import type { ScopeValue } from "@/lib/scope";
import type { PermissionsData } from "./api";

type Role = PermissionsData["requestRoles"][number];
type Permission = "request" | "manage";

const EMPTY_MEANS: Record<Permission, string> = {
  request: "With no roles, every member can create requests.",
  manage: "With no roles, only admins can manage other people's requests.",
};

/**
 * `/permissions add|remove|show`: the two role lists. Only Administrators and
 * bot owners may change them (Manage Channels is not enough); everyone else
 * sees them read-only. Every change saves at once.
 */
export function PermissionsCard({ scope, data, roles, canEdit }: { scope: ScopeValue; data: PermissionsData; roles: Role[]; canEdit: boolean }) {
  const rules = data.summary.split("\n").filter((line) => line.startsWith("-#"));
  return (
    <Card>
      <CardHeader className="flex-wrap justify-between">
        <CardTitle>Permissions</CardTitle>
        {canEdit ? null : (
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <Lock className="size-3.5" /> Only Administrators can change these
          </span>
        )}
      </CardHeader>
      <CardContent className="grid gap-5">
        <div className="grid gap-5 md:grid-cols-2">
          <RoleList scope={scope} permission="request" label={data.labels.request} selected={data.requestRoles} roles={roles} canEdit={canEdit} />
          <RoleList scope={scope} permission="manage" label={data.labels.manage} selected={data.manageRoles} roles={roles} canEdit={canEdit} />
        </div>
        {rules.length ? <DiscordText text={rules.join("\n")} className="text-sm text-muted-foreground" /> : null}
      </CardContent>
    </Card>
  );
}

function RoleList({
  scope,
  permission,
  label,
  selected,
  roles,
  canEdit,
}: {
  scope: ScopeValue;
  permission: Permission;
  label: string;
  selected: Role[];
  roles: Role[];
  canEdit: boolean;
}) {
  const run = useAction();
  const [busy, setBusy] = useState(false);
  const ids = selected.map((r) => r.id);
  const save = async (next: string[]) => {
    setBusy(true);
    await run(() => apiSend("PUT", `${guildPath(scope.guild.id)}/permissions/${permission}`, { roleIds: next }));
    setBusy(false);
  };
  const addable = roles.filter((r) => !ids.includes(r.id));
  const selectId = `perm-${permission}`;

  return (
    <div className="grid content-start gap-2">
      <div className="grid gap-0.5">
        <label htmlFor={canEdit ? selectId : undefined} className="text-sm font-medium">
          {label} <span className="font-mono text-xs font-normal text-muted-foreground">{permission}</span>
        </label>
        <span className="text-xs text-muted-foreground">{EMPTY_MEANS[permission]}</span>
      </div>
      <ul className="flex min-h-9 flex-wrap items-center gap-1.5" aria-label={`${label} roles`}>
        {selected.length === 0 ? <li className="text-sm text-muted-foreground">{permission === "request" ? "Everyone" : "Admins only"}</li> : null}
        {selected.map((r) => (
          <li key={r.id} className="inline-flex items-center gap-1.5 rounded-full border bg-secondary py-1 pr-1 pl-2.5 text-sm">
            <RoleDot color={r.color} />
            {r.name}
            {canEdit ? (
              <button
                type="button"
                disabled={busy}
                aria-label={`Remove ${r.name}`}
                onClick={() => void save(ids.filter((id) => id !== r.id))}
                className="inline-flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors disabled:opacity-50 [@media(hover:hover)]:hover:bg-accent [@media(hover:hover)]:hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            ) : (
              <span className="w-1.5" />
            )}
          </li>
        ))}
      </ul>
      {canEdit ? (
        <NativeSelect id={selectId} value="" disabled={busy || addable.length === 0} onChange={(e) => e.target.value && void save([...ids, e.target.value])}>
          <option value="">{addable.length ? "Add a role" : "Every role is in the list"}</option>
          {addable.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </NativeSelect>
      ) : null}
    </div>
  );
}

/** Discord's role colour; the default (no colour) shows as a muted dot. */
export function RoleDot({ color }: { color: string }) {
  const none = !color || color === "#000000";
  return <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: none ? "var(--muted-foreground)" : color }} />;
}
