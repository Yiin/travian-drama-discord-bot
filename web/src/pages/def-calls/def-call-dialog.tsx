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
import { usePageScope } from "@/lib/requests";

const NOTE_MAX = 200;

/** `/def request`: opens a def call with its own thread in Discord. */
export function NewDefCallDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { base } = usePageScope();
  const run = useAction();
  const [coords, setCoords] = useState("");
  const [landing, setLanding] = useState("");
  const [limit, setLimit] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const xy = parseCoordsText(coords);
  const limitN = limit.trim() ? parseAmount(limit) : undefined;
  const ready = xy !== null && landing.trim() !== "" && limitN !== null && (limitN === undefined || limitN >= 1);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    const result = await run(() =>
      apiSend("POST", `${base}/def-calls`, { coords: formatCoords(xy.x, xy.y), landing: landing.trim(), limit: limitN, note: note.trim() || undefined }),
    );
    setBusy(false);
    if (result?.ok) {
      setCoords("");
      setLanding("");
      setLimit("");
      setNote("");
      onOpenChange(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Call def" description="Ask for defense against an incoming attack. Discord gets a thread for it.">
        <form onSubmit={submit} className="grid gap-4">
          <CoordsField value={coords} onChange={setCoords} autoFocus />
          <Field
            label="Landing time"
            htmlFor="def-landing"
            hint={
              <>
                Server time, <span className="font-mono">23:59:30</span>. Or paste the game's line, like{" "}
                <span className="font-mono">in 1:02:03 hrs. at 23:59:30</span>.
              </>
            }
          >
            <Input id="def-landing" value={landing} onChange={(e) => setLanding(e.target.value)} placeholder="23:59:30" autoComplete="off" className="font-mono" />
          </Field>
          <AmountField label="Troops needed" value={limit} onChange={setLimit} unit="troops" hint="Optional. Leave empty to take all the defense you can get." />
          <Field label="Note" htmlFor="def-note" optional hint={`${note.length}/${NOTE_MAX}`}>
            <Input id="def-note" value={note} maxLength={NOTE_MAX} onChange={(e) => setNote(e.target.value)} placeholder="Wave count, what is attacking, what to send" />
          </Field>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" variant="primary" disabled={!ready || busy}>
              {busy ? <Loader2 className="animate-spin" /> : null} Call def
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
