import { Link, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { AlertTriangle, Compass, RefreshCw, type LucideIcon } from "lucide-react";
import { ApiError } from "@/lib/api";
import { DiscordText } from "./discord-text";
import { Button } from "./ui/button";

/** The body of a route that failed or does not exist: icon, title, text, and a way back to Servers. */
function RouteMessage({ icon: Icon, title, children, actions }: { icon: LucideIcon; title: string; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-2 py-12 text-center sm:py-16">
      <span className="inline-flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-6" />
      </span>
      <h1 className="text-lg font-semibold tracking-[-0.01em]">{title}</h1>
      <div className="text-sm text-balance text-muted-foreground">{children}</div>
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        {actions}
        <Button asChild variant={actions ? "secondary" : "primary"}>
          <Link to="/servers">Go to your servers</Link>
        </Button>
      </div>
    </div>
  );
}

/** A route threw while loading or rendering. Retry re-runs its loaders and renders it again. */
export function RouteError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  const retry = () => {
    reset();
    void router.invalidate();
  };
  return (
    <RouteMessage
      icon={AlertTriangle}
      title="This page hit an error"
      actions={
        <Button variant="primary" onClick={retry}>
          <RefreshCw /> Try again
        </Button>
      }
    >
      {error instanceof ApiError ? (
        <DiscordText text={error.message.replace(/^⚠️\s*/, "")} />
      ) : (
        <p>Try again. If it keeps happening, the bot in Discord still works as usual.</p>
      )}
    </RouteMessage>
  );
}

/** An address that leads nowhere. */
export function RouteNotFound() {
  return (
    <RouteMessage icon={Compass} title="Page not found">
      <p>This address does not lead anywhere. Check the link, or pick a server.</p>
    </RouteMessage>
  );
}
