import { useState } from "react";
import { AlertDialog as A } from "radix-ui";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { Input, Label } from "./ui/input";

/**
 * Asks before a change. With `typed`, the user must type that word first
 * (for "Reset stats" and other changes that cannot be undone).
 */
export function ConfirmDialog({
  trigger,
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  danger,
  typed,
  onConfirm,
}: {
  trigger?: React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  title: string;
  description: React.ReactNode;
  confirmLabel: string;
  danger?: boolean;
  typed?: string;
  onConfirm: () => void | Promise<unknown>;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [innerOpen, setInnerOpen] = useState(false);
  const isOpen = open ?? innerOpen;
  const setOpen = (next: boolean) => {
    if (!next) setText("");
    (onOpenChange ?? setInnerOpen)(next);
  };
  const blocked = typed !== undefined && text.trim().toLowerCase() !== typed.toLowerCase();
  const confirm = async () => {
    setBusy(true);
    try {
      await onConfirm();
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <A.Root open={isOpen} onOpenChange={setOpen}>
      {trigger ? <A.Trigger asChild>{trigger}</A.Trigger> : null}
      <A.Portal>
        <A.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] data-[state=open]:animate-fade-in" />
        <A.Content
          className={cn(
            "fixed z-50 grid w-full gap-4 border bg-popover p-5 text-popover-foreground shadow-pop data-[state=open]:animate-pop-in",
            "inset-x-0 bottom-0 rounded-t-xl pb-[max(1.25rem,env(safe-area-inset-bottom))]",
            "sm:inset-x-auto sm:bottom-auto sm:top-1/2 sm:left-1/2 sm:max-w-md sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl sm:pb-5",
          )}
        >
          <div className="grid gap-1.5">
            <A.Title className="text-base font-semibold">{title}</A.Title>
            <A.Description className="text-sm text-muted-foreground">{description}</A.Description>
          </div>
          {typed !== undefined ? (
            <div className="grid gap-1.5">
              <Label htmlFor="confirm-typed">
                Type <span className="font-mono">{typed}</span> to confirm
              </Label>
              <Input id="confirm-typed" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" autoFocus />
            </div>
          ) : null}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <A.Cancel asChild>
              <Button variant="ghost">Cancel</Button>
            </A.Cancel>
            <Button variant={danger ? "danger" : "primary"} disabled={blocked || busy} onClick={confirm}>
              {confirmLabel}
            </Button>
          </div>
        </A.Content>
      </A.Portal>
    </A.Root>
  );
}
