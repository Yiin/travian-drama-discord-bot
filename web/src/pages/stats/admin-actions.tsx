import { useState } from "react";
import { Loader2, RotateCcw, SlidersHorizontal } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { MemberPicker, type MemberOption } from "@/components/member-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Input, Label } from "@/components/ui/input";
import { useAction } from "@/lib/actions";
import { apiSend, scopePath } from "@/lib/api";
import type { ScopeValue } from "@/lib/scope";

/** `/stats add`: add or subtract troops at a village, for yourself or another member. Config admins only. */
export function AdjustStatsDialog({
  scope,
  open,
  onOpenChange,
  initialMember,
}: {
  scope: ScopeValue;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialMember?: MemberOption | null;
}) {
  const run = useAction();
  const [coords, setCoords] = useState("");
  const [troops, setTroops] = useState("");
  const [member, setMember] = useState<MemberOption | null>(initialMember ?? null);
  const [busy, setBusy] = useState(false);
  const amount = Number(troops.replace(/[\s,]/g, "").replace(/[−–—]/g, "-"));
  const valid = coords.trim() !== "" && troops.trim() !== "" && Number.isInteger(amount) && amount !== 0;

  const change = (next: boolean) => {
    if (next) setMember(initialMember ?? null);
    else {
      setCoords("");
      setTroops("");
    }
    onOpenChange(next);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    const result = await run(() =>
      apiSend("POST", `${scopePath(scope.guild.id, scope.confed)}/stats/adjust`, {
        coords: coords.trim(),
        troops: amount,
        forUserId: member?.id,
      }),
    );
    setBusy(false);
    if (result?.ok) change(false);
  };

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent title="Adjust stats" description="Add troops to the stats without a request, or subtract them with a minus sign.">
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="adjust-coords">Village coordinates</Label>
              <Input id="adjust-coords" value={coords} onChange={(e) => setCoords(e.target.value)} placeholder="12|-34" autoComplete="off" autoFocus required />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="adjust-troops">Troops</Label>
              <Input
                id="adjust-troops"
                value={troops}
                onChange={(e) => setTroops(e.target.value)}
                placeholder="2000 or -500"
                inputMode="numeric"
                autoComplete="off"
                aria-invalid={troops.trim() !== "" && !(Number.isInteger(amount) && amount !== 0)}
                required
              />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="adjust-member">Credit to</Label>
            <MemberPicker id="adjust-member" value={member} onChange={setMember} placeholder="Yourself, or search a member" />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => change(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !valid}>
              {busy ? <Loader2 className="animate-spin" /> : null}
              {amount < 0 ? "Subtract troops" : "Add troops"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The admin buttons in the Stats header: Adjust and Reset (`/stats add`, `/stats reset`). */
export function StatsAdminActions({ scope, confedName }: { scope: ScopeValue; confedName: string }) {
  const run = useAction();
  const [adjustOpen, setAdjustOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setAdjustOpen(true)} className="max-sm:flex-1">
        <SlidersHorizontal /> Adjust stats
      </Button>
      <ConfirmDialog
        trigger={
          <Button size="sm" variant="outline" className="max-sm:flex-1">
            <RotateCcw /> Reset stats
          </Button>
        }
        title={`Reset defense stats for ${confedName}?`}
        description="Every member's troop total and every village total goes back to zero. This cannot be undone."
        confirmLabel="Reset stats"
        danger
        typed="reset"
        onConfirm={() => run(() => apiSend("POST", `${scopePath(scope.guild.id, scope.confed)}/stats/reset`, { confirm: "reset" }))}
      />
      <AdjustStatsDialog scope={scope} open={adjustOpen} onOpenChange={setAdjustOpen} />
    </>
  );
}
