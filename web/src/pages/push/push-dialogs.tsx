import { useId, useState } from "react";
import { ArrowRight, Loader2 } from "lucide-react";
import { AmountField, CoordsField, Field, parseCoordsText } from "@/components/request-kit";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAction } from "@/lib/actions";
import { apiSend, type ActionEnvelope } from "@/lib/api";
import { parseAmount } from "@/lib/amount";
import { formatCoords, formatResources } from "@/lib/format";
import { usePageScope, usePeople, type Push } from "@/lib/requests";

type OpenProps = { open: boolean; onOpenChange: (open: boolean) => void };

function Footer({ busy, ready, label }: { busy: boolean; ready: boolean; label: string }) {
  return (
    <DialogFooter>
      <DialogClose asChild>
        <Button type="button" variant="ghost">
          Cancel
        </Button>
      </DialogClose>
      <Button type="submit" variant="primary" disabled={!ready || busy}>
        {busy ? <Loader2 className="animate-spin" /> : null} {label}
      </Button>
    </DialogFooter>
  );
}

/** Runs `send` through `useAction`, keeps the busy flag, and closes the dialog on success. */
function useSubmit(onOpenChange: (open: boolean) => void, reset?: () => void) {
  const run = useAction();
  const [busy, setBusy] = useState(false);
  const submit = async (send: () => Promise<ActionEnvelope>) => {
    if (busy) return;
    setBusy(true);
    const result = await run(send);
    setBusy(false);
    if (result?.ok) {
      reset?.();
      onOpenChange(false);
    }
  };
  return { busy, submit };
}

/** `/push request`. */
export function NewPushDialog({ open, onOpenChange }: OpenProps) {
  const { base } = usePageScope();
  const [coords, setCoords] = useState("");
  const [amount, setAmount] = useState("");
  const { busy, submit } = useSubmit(onOpenChange, () => {
    setCoords("");
    setAmount("");
  });
  const xy = parseCoordsText(coords);
  const n = parseAmount(amount);
  const ready = xy !== null && n !== null && n >= 1;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Request a push" description="Ask for resources for a village. Discord gets a thread for it.">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) void submit(() => apiSend("POST", `${base}/pushes`, { coords: formatCoords(xy.x, xy.y), amount: n }));
          }}
        >
          <CoordsField value={coords} onChange={setCoords} autoFocus />
          <AmountField label="Resources needed" value={amount} onChange={setAmount} unit="resources" hint="All four resources together, like 2M or 500k." />
          <Footer busy={busy} ready={ready} label="Request push" />
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** `/push edit`: change how much the push needs. */
export function EditPushDialog({ push, ...props }: OpenProps & { push: Push }) {
  const { base } = usePageScope();
  const [amount, setAmount] = useState(String(push.resourcesNeeded));
  const { busy, submit } = useSubmit(props.onOpenChange);
  const n = parseAmount(amount);
  const ready = n !== null && n >= 1 && n !== push.resourcesNeeded;
  return (
    <Dialog {...props}>
      <DialogContent title={`Edit push #${push.id}`} description={`It needs ${formatResources(push.resourcesNeeded)} now, and ${formatResources(push.resourcesSent)} is sent.`}>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) void submit(() => apiSend("PATCH", `${base}/pushes/${push.id}`, { amount: n }));
          }}
        >
          <AmountField label="Resources needed" value={amount} onChange={setAmount} unit="resources" autoFocus />
          <Footer busy={busy} ready={ready} label="Save" />
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A text field with suggestions (linked accounts, contributors). Any name is allowed. */
export function AccountField({
  label,
  value,
  onChange,
  options,
  hint,
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: string[];
  hint?: React.ReactNode;
  autoFocus?: boolean;
}) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <Input id={id} list={`${id}-list`} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" autoFocus={autoFocus} placeholder="In-game account name" />
      <datalist id={`${id}-list`}>
        {options.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
    </Field>
  );
}

/** `/push contributor transfer`: move one account's contribution onto another account (managers). */
export function TransferContributionDialog({ push, ...props }: OpenProps & { push: Push }) {
  const { base } = usePageScope();
  const people = usePeople();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const { busy, submit } = useSubmit(props.onOpenChange);
  const source = push.contributors.find((c) => c.accountName.toLowerCase() === from.trim().toLowerCase());
  const ready = !!source && to.trim() !== "" && to.trim().toLowerCase() !== from.trim().toLowerCase();
  return (
    <Dialog {...props}>
      <DialogContent title="Transfer a contribution" description={`Credit what one account sent to push #${push.id} to another account instead.`}>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) void submit(() => apiSend("POST", `${base}/pushes/${push.id}/transfer`, { from: source.accountName, to: to.trim() }));
          }}
        >
          <AccountField
            label="From"
            value={from}
            onChange={setFrom}
            options={push.contributors.map((c) => c.accountName)}
            autoFocus
            hint={source ? <span className="tabular-nums">Sent {formatResources(source.resources)}</span> : from.trim() ? "No contributor by that name." : "An account that sent to this push."}
          />
          <AccountField label="To" value={to} onChange={setTo} options={people.accounts()} hint="The account that should get the credit." />
          {source && to.trim() ? (
            <p className="flex flex-wrap items-center gap-1.5 rounded-md bg-muted px-3 py-2 text-sm">
              <span className="font-medium">{source.accountName}</span>
              <ArrowRight className="size-4 text-muted-foreground" aria-label="to" />
              <span className="font-medium">{to.trim()}</span>
              <span className="ml-auto tabular-nums text-muted-foreground">{formatResources(source.resources)}</span>
            </p>
          ) : null}
          <Footer busy={busy} ready={ready} label="Transfer" />
        </form>
      </DialogContent>
    </Dialog>
  );
}
