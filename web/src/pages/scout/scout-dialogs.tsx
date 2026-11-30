import { useState } from "react";
import { Loader2 } from "lucide-react";
import { CoordsField, Field, parseCoordsText } from "@/components/request-kit";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAction } from "@/lib/actions";
import { apiSend, type ActionEnvelope } from "@/lib/api";
import { formatCoords } from "@/lib/format";
import { usePageScope, useServerKey, type Scout } from "@/lib/requests";

const NOTE_MAX = 200;
type OpenProps = { open: boolean; onOpenChange: (open: boolean) => void };

/** A one-form dialog: runs `send` through `useAction` and closes on success. */
function FormDialog({
  title,
  description,
  submitLabel,
  ready,
  send,
  onDone,
  children,
  ...props
}: OpenProps & {
  title: string;
  description: React.ReactNode;
  submitLabel: string;
  ready: boolean;
  send: () => Promise<ActionEnvelope>;
  onDone?: () => void;
  children: React.ReactNode;
}) {
  const run = useAction();
  const [busy, setBusy] = useState(false);
  return (
    <Dialog {...props}>
      <DialogContent title={title} description={description}>
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!ready || busy) return;
            setBusy(true);
            const result = await run(send);
            setBusy(false);
            if (result?.ok) {
              onDone?.();
              props.onOpenChange(false);
            }
          }}
        >
          {children}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" variant="primary" disabled={!ready || busy}>
              {busy ? <Loader2 className="animate-spin" /> : null} {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** `/scout request`: posts a scout card and pings the scout role. */
export function NewScoutDialog(props: OpenProps) {
  const { base } = usePageScope();
  const [coords, setCoords] = useState("");
  const [note, setNote] = useState("");
  const xy = parseCoordsText(coords);
  const ready = xy !== null && note.trim() !== "";
  return (
    <FormDialog
      {...props}
      title="Request a scout"
      description="Ask scouts to check a village. Discord posts a card and pings the scout role."
      submitLabel="Request scout"
      ready={ready}
      send={() => apiSend("POST", `${base}/scouts`, { coords: xy ? formatCoords(xy.x, xy.y) : "", note: note.trim() })}
      onDone={() => {
        setCoords("");
        setNote("");
      }}
    >
      <CoordsField value={coords} onChange={setCoords} autoFocus />
      <Field label="What to look for" htmlFor="scout-note" hint={`${note.length}/${NOTE_MAX}`}>
        <Input id="scout-note" value={note} maxLength={NOTE_MAX} onChange={(e) => setNote(e.target.value)} placeholder="Catapults? How much def is home?" />
      </Field>
    </FormDialog>
  );
}

/** The "I'm going" modal: when your scouts land, in server time. Sending again changes your time. */
export function GoingDialog({ scout, current, ...props }: OpenProps & { scout: Scout; current?: string }) {
  const { base } = usePageScope();
  const [time, setTime] = useState(current ?? "");
  return (
    <FormDialog
      {...props}
      title={current ? `Change your time for ${scout.label}` : `Going to scout ${scout.label}`}
      description="Say when your scouts land. The requester gets a ping when they do."
      submitLabel={current ? "Save time" : "I'm going"}
      ready={time.trim() !== ""}
      send={() => apiSend("PUT", `${base}/scouts/${scout.id}/going`, { time: time.trim() })}
    >
      <Field
        label="Scouts land at"
        htmlFor="scout-time"
        hint={
          <>
            Server time, <span className="font-mono">23:59:30</span>. Or paste the game's line, like <span className="font-mono">in 0:12:03 hrs. at 23:59:30</span>.
          </>
        }
      >
        <Input id="scout-time" value={time} onChange={(e) => setTime(e.target.value)} placeholder="23:59:30" autoComplete="off" autoFocus className="font-mono" />
      </Field>
    </FormDialog>
  );
}

/** The result modal (`/scout result`): the report link marks the scout done. */
export function ResultDialog({ scout, ...props }: OpenProps & { scout: Scout }) {
  const { base } = usePageScope();
  const serverKey = useServerKey();
  const [link, setLink] = useState("");
  const looksRight = (() => {
    try {
      const host = new URL(link.trim()).hostname.toLowerCase();
      return host === "travian.com" || host.endsWith(".travian.com");
    } catch {
      return false;
    }
  })();
  const typed = link.trim() !== "";
  return (
    <FormDialog
      {...props}
      title={`Post the result for ${scout.label}`}
      description="Paste the shared report link from the game. The scout is then done."
      submitLabel="Post result"
      ready={looksRight}
      send={() => apiSend("POST", `${base}/scouts/${scout.id}/result`, { link: link.trim() })}
    >
      <Field
        label="Report link"
        htmlFor="scout-link"
        error={typed && !looksRight ? "Paste a Travian report link. It starts with https:// and has travian.com in it." : null}
        hint={`In the report, use Share and copy the link${serverKey ? `, like https://${serverKey}.travian.com/report?…` : "."}`}
      >
        <Input
          id="scout-link"
          type="url"
          inputMode="url"
          value={link}
          onChange={(e) => setLink(e.target.value)}
          placeholder="https://…travian.com/…"
          autoComplete="off"
          autoFocus
          aria-invalid={(typed && !looksRight) || undefined}
        />
      </Field>
    </FormDialog>
  );
}
