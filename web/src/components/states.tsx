import { AlertTriangle, RefreshCw } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { DiscordText } from "./discord-text";
import { Button } from "./ui/button";

/** Nothing to show yet, and what to do about it. */
export function EmptyState({ icon: Icon, title, children, className }: { icon?: LucideIcon; title: string; children?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-8 text-center", className)}>
      {Icon ? (
        <span className="mb-1 inline-flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Icon className="size-5" />
        </span>
      ) : null}
      <p className="text-sm font-medium">{title}</p>
      {children ? <div className="max-w-sm text-sm text-muted-foreground">{children}</div> : null}
    </div>
  );
}

/** A failed read, with the server's own error text and a retry button. */
export function ErrorState({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  const text = error instanceof ApiError ? error.message : "⚠️ **Could not load this.** Check your connection and try again.";
  return (
    <div role="alert" className={cn("flex items-start gap-3 rounded-lg border border-danger/30 bg-danger-soft/50 p-4 text-sm", className)}>
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />
      <DiscordText text={text.replace(/^⚠️\s*/, "")} className="flex-1" />
      {onRetry ? (
        <Button size="sm" variant="ghost" onClick={onRetry}>
          <RefreshCw /> Retry
        </Button>
      ) : null}
    </div>
  );
}
