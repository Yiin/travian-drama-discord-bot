import { useState } from "react";
import { Loader2 } from "lucide-react";
import { AmountField, CoordsField, Field, parseCoordsText } from "@/components/request-kit";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAction } from "@/lib/actions";
import { apiSend } from "@/lib/api";
import { parseAmount } from "@/lib/amount";
import { formatCoords } from "@/lib/format";
import { usePageScope, type StackRequest } from "@/lib/requests";

const NOTE_MAX = 100;

function NoteField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Field label="Note" htmlFor="stack-note" optional hint={`${value.length}/${NOTE_MAX}`}>
      <Input id="stack-note" value={value} maxLength={NOTE_MAX} onChange={(e) => onChange(e.target.value)} placeholder="Wall level, what troops, anything senders should know" />
    </Field>
  );
}

/** `/stack request`. */
export function NewStackDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { base } = usePageScope();
  const run = useAction();
  const [coords, setCoords] = useState("");
  const [needed, setNeeded] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const xy = parseCoordsText(coords);
  const amount = parseAmount(needed);
  const ready = xy !== null && amount !== null && amount >= 1;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    const result = await run(() => apiSend("POST", `${base}/stack`, { coords: formatCoords(xy.x, xy.y), troopsNeeded: amount, note: note.trim() || undefined }));
    setBusy(false);
    if (result?.ok) {
      setCoords("");
      setNeeded("");
      setNote("");
      onOpenChange(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Request a stack" description="Ask for long-term defense in a village. It joins the end of the queue.">
        <form onSubmit={submit} className="grid gap-4">
          <CoordsField value={coords} onChange={setCoords} autoFocus />
          <AmountField label="Troops needed" value={needed} onChange={setNeeded} unit="troops" />
          <NoteField value={note} onChange={setNote} />
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" variant="primary" disabled={!ready || busy}>
              {busy ? <Loader2 className="animate-spin" /> : null} Request stack
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** `/stack edit`: troops needed, troops sent and the note. */
export function EditStackDialog({ request, onOpenChange }: { request: StackRequest | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={request !== null} onOpenChange={onOpenChange}>
      {request ? <EditStackForm key={request.id} request={request} onDone={() => onOpenChange(false)} /> : null}
    </Dialog>
  );
}

function EditStackForm({ request, onDone }: { request: StackRequest; onDone: () => void }) {
  const { base } = usePageScope();
  const run = useAction();
  const [needed, setNeeded] = useState(String(request.troopsNeeded));
  const [sent, setSent] = useState(String(request.troopsSent));
  const [note, setNote] = useState(request.note);
  const [busy, setBusy] = useState(false);
  const neededN = parseAmount(needed);
  const sentN = parseAmount(sent);
  const body = {
    troopsNeeded: neededN !== request.troopsNeeded ? neededN : undefined,
    troopsSent: sentN !== request.troopsSent ? sentN : undefined,
    note: note.trim() !== request.note ? note.trim() : undefined,
  };
  const valid = neededN !== null && neededN >= 1 && sentN !== null;
  const changed = body.troopsNeeded !== undefined || body.troopsSent !== undefined || body.note !== undefined;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || !changed || busy) return;
    setBusy(true);
    const result = await run(() => apiSend("PATCH", `${base}/stack/${request.id}`, body));
    setBusy(false);
    if (result?.ok) onDone();
  };

  return (
    <DialogContent title={`Edit stack #${request.id}`} description={`${formatCoords(request.x, request.y)}${request.village ? ` · ${request.village.villageName}` : ""}`}>
      <form onSubmit={submit} className="grid gap-4">
        <AmountField label="Troops needed" value={needed} onChange={setNeeded} unit="troops" />
        <AmountField label="Troops sent" value={sent} onChange={setSent} unit="troops" allowZero hint="The total so far. Fix it when a report was wrong." />
        <NoteField value={note} onChange={setNote} />
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="ghost">
              Cancel
            </Button>
          </DialogClose>
          <Button type="submit" variant="primary" disabled={!valid || !changed || busy}>
            {busy ? <Loader2 className="animate-spin" /> : null} Save
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

/** `/stack move`: pick a position by number (for long moves where dragging is slow). */
export function MoveStackDialog({ request, total, onOpenChange }: { request: StackRequest | null; total: number; onOpenChange: (open: boolean) => void }) {
  const { base } = usePageScope();
  const run = useAction();
  const [position, setPosition] = useState("");
  const [busy, setBusy] = useState(false);
  const n = Number(position);
  const valid = request !== null && Number.isInteger(n) && n >= 1 && n <= total && n !== request.position;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || busy || !request) return;
    setBusy(true);
    const result = await run(() => apiSend("POST", `${base}/stack/${request.id}/move`, { position: n }));
    setBusy(false);
    if (result?.ok) onOpenChange(false);
  };

  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) setPosition("");
        onOpenChange(open);
      }}
    >
      {request ? (
        <DialogContent title={`Move stack #${request.id}`} description={`Now at position ${request.position} of ${total}.`}>
          <form onSubmit={submit} className="grid gap-4">
            <Field label="New position" htmlFor="stack-position" hint={`1 is the top of the queue, ${total} the end.`}>
              <Input id="stack-position" type="number" inputMode="numeric" min={1} max={total} value={position} onChange={(e) => setPosition(e.target.value)} autoFocus />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setPosition("1")}>
                Top
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setPosition(String(total))}>
                End
              </Button>
            </div>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="ghost">
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" variant="primary" disabled={!valid || busy}>
                Move
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
