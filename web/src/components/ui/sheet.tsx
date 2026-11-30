import { Dialog as D } from "radix-ui";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

export const Sheet = D.Root;

/**
 * A drawer for one record's details: slides in from the right on desktop,
 * up from the bottom on phones. The header stays put; the body scrolls.
 */
export function SheetContent({
  className,
  children,
  title,
  description,
  actions,
  ...props
}: Omit<React.ComponentProps<typeof D.Content>, "title"> & { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] data-[state=open]:animate-fade-in" />
      <D.Content
        className={cn(
          "fixed z-50 flex flex-col border bg-popover text-popover-foreground shadow-pop outline-none",
          "inset-x-0 bottom-0 max-h-[92dvh] rounded-t-xl data-[state=open]:animate-sheet-up",
          "sm:inset-y-0 sm:right-0 sm:left-auto sm:max-h-none sm:w-[30rem] sm:rounded-none sm:rounded-l-xl sm:data-[state=open]:animate-sheet-in",
          className,
        )}
        {...props}
      >
        <div className="flex items-start gap-3 border-b px-5 pt-4 pb-3">
          <div className="grid min-w-0 flex-1 gap-1">
            <D.Title className="text-base font-semibold tracking-[-0.01em]">{title}</D.Title>
            {description ? (
              <D.Description asChild>
                <div className="text-sm text-muted-foreground">{description}</div>
              </D.Description>
            ) : (
              <D.Description className="sr-only">Details</D.Description>
            )}
          </div>
          {actions}
          <D.Close className="-mr-2 inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors [@media(hover:hover)]:hover:bg-accent [@media(hover:hover)]:hover:text-foreground">
            <X className="size-4" />
            <span className="sr-only">Close</span>
          </D.Close>
        </div>
        <div className="grid min-h-0 flex-1 content-start gap-5 overflow-y-auto px-5 py-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">{children}</div>
      </D.Content>
    </D.Portal>
  );
}
