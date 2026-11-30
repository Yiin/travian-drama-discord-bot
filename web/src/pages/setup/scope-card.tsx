import { useState } from "react";
import { CheckCircle2, Circle, Loader2, Rocket, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { useAction } from "@/lib/actions";
import { apiSend, guildPath, scopePath, type ActionEnvelope } from "@/lib/api";
import type { ScopeValue } from "@/lib/scope";
import { cn } from "@/lib/utils";
import type { SetupData } from "./api";
import { ChannelSelect } from "./channel-select";

type ScopeView = SetupData["main"];
type Kind = keyof ScopeView["channels"];

/** Same order and names as the setup panel (`CHANNEL_KIND_LABEL`). */
const KINDS: { kind: Kind; label: string; hint: string }[] = [
  { kind: "defense", label: "Stack requests", hint: "The stack panel lives here." },
  { kind: "defcalls", label: "Defense calls", hint: "One thread per call." },
  { kind: "scout", label: "Scouting", hint: "Scout requests and the scout role ping." },
  { kind: "push", label: "Resource pushes", hint: "One thread per push." },
];

export function Check({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-2 text-sm">
      {ok ? <CheckCircle2 className="size-4 shrink-0 text-success" /> : <Circle className="size-4 shrink-0 text-muted-foreground" />}
      <span className={cn(!ok && "text-muted-foreground")}>{children}</span>
    </li>
  );
}

/**
 * One confed's setup (`/setup channel`, `/setup scoutrole`, Finish setup):
 * four channel pickers that only offer channels in the confed's category,
 * the scout role, and Finish once the server and one channel are set.
 */
export function ScopeCard({ scope, view, data, removable }: { scope: ScopeValue; view: ScopeView; data: SetupData; removable: boolean }) {
  const run = useAction();
  const [busy, setBusy] = useState<string | null>(null);
  const base = scopePath(scope.guild.id, view.id);
  const send = async (key: string, call: () => Promise<ActionEnvelope>) => {
    setBusy(key);
    const result = await run(call);
    setBusy(null);
    return result;
  };
  const status = view.status;

  return (
    <Card>
      <CardHeader className="flex-wrap justify-between">
        <div className="grid gap-0.5">
          <CardTitle>{removable ? view.name : data.confeds.length ? "Main confed" : "Channels and roles"}</CardTitle>
          <span className="text-xs text-muted-foreground">
            {view.categoryName ? `Channels in the ${view.categoryName} category` : data.confeds.length ? "Channels outside every confed category" : "Where the bot posts"}
          </span>
        </div>
        {removable ? (
          <ConfirmDialog
            trigger={
              <Button size="sm" variant="ghost">
                <Trash2 /> Remove confed
              </Button>
            }
            title={`Remove ${view.name}?`}
            description="Its channels go back to the main confed. Its requests, stats and history stay stored but are not shown."
            confirmLabel="Remove confed"
            danger
            onConfirm={() => run(() => apiSend("DELETE", `${guildPath(scope.guild.id)}/confeds/${view.id}`))}
          />
        ) : null}
      </CardHeader>
      <CardContent className="grid gap-5">
        <div className="grid gap-4 sm:grid-cols-2">
          {KINDS.map(({ kind, label, hint }) => {
            const id = `${view.id}-${kind}`;
            const value = view.channels[kind] ?? "";
            const known = view.pickableChannels.some((c) => c.id === value);
            return (
              <div key={kind} className="grid content-start gap-1.5">
                <Label htmlFor={id} className="flex items-center gap-1.5">
                  {label}
                  {busy === kind ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" /> : null}
                </Label>
                <ChannelSelect
                  id={id}
                  channels={known || !value ? view.pickableChannels : [...view.pickableChannels, { id: value, name: "deleted-channel", parentId: null }]}
                  categories={data.categories}
                  value={value}
                  placeholder="Not set"
                  disabled={busy !== null}
                  onChange={(channelId) => void send(kind, () => apiSend("PUT", `${base}/setup/channels/${kind}`, { channelId }))}
                />
                <span className="text-xs text-muted-foreground">{hint}</span>
              </div>
            );
          })}
          <div className="grid content-start gap-1.5">
            <Label htmlFor={`${view.id}-scout-role`} className="flex items-center gap-1.5">
              Scout role
              {busy === "role" ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" /> : null}
            </Label>
            <NativeSelect
              id={`${view.id}-scout-role`}
              value={view.scoutRoleId ?? ""}
              disabled={busy !== null}
              onChange={(e) => void send("role", () => apiSend("PUT", `${base}/setup/scout-role`, { roleId: e.target.value || null }))}
            >
              <option value="">No scout role</option>
              {data.roles.map((r) => (
                <option key={r.id} value={r.id}>
                  @{r.name}
                </option>
              ))}
            </NativeSelect>
            <span className="text-xs text-muted-foreground">Pinged on every scout request.</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            <Check ok={status.channelCount === 4}>{status.channelCount} of 4 channels</Check>
            <Check ok={status.scoutRole}>Scout role</Check>
          </ul>
          <Button
            size="sm"
            variant={status.canFinish ? "primary" : "secondary"}
            disabled={!status.canFinish || busy !== null}
            onClick={() =>
              void send("finish", async () => {
                const result = await apiSend("POST", `${base}/setup/finish`);
                // shortcut: the finish action answers with empty text (bead filed); show the setup panel's own heading.
                return result.ok && !result.confirm ? { ...result, confirm: "✅ Setup complete" } : result;
              })
            }
          >
            {busy === "finish" ? <Loader2 className="animate-spin" /> : <Rocket />} Finish setup
          </Button>
        </div>
        {status.canFinish ? (
          <p className="-mt-3 text-xs text-muted-foreground">Finish setup posts the stack panel, the def-call hub and a hint in the push and scout channels.</p>
        ) : null}
      </CardContent>
    </Card>
  );
}
