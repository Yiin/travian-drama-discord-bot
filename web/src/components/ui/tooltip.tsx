import { Tooltip as T } from "radix-ui";
import { cn } from "@/lib/utils";

export const TooltipProvider = T.Provider;

/** A short hint on hover or keyboard focus. Never the only place for information a touch user needs. */
export function Tooltip({ content, children, side = "top" }: { content: React.ReactNode; children: React.ReactNode; side?: "top" | "bottom" | "left" | "right" }) {
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content
          side={side}
          sideOffset={6}
          collisionPadding={8}
          className={cn("z-50 max-w-64 rounded-md bg-foreground px-2.5 py-1.5 text-xs text-background shadow-pop data-[state=delayed-open]:animate-fade-in")}
        >
          {content}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
