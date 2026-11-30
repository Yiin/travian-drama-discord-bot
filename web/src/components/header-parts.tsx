import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { BookOpen, LayoutGrid, LogOut, Moon, Sun } from "lucide-react";
import { apiSend } from "@/lib/api";
import { useLiveStatus } from "@/lib/live";
import { useSession } from "@/lib/queries";
import { setTheme, useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { Avatar } from "./ui/avatar";
import { Button } from "./ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { Tooltip } from "./ui/tooltip";

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn("size-7", className)}>
      <rect width="32" height="32" rx="8" className="fill-foreground/[0.06] dark:fill-white/[0.06]" />
      <path d="M16 5l9 4v6.5c0 5.6-3.8 10-9 11.5-5.2-1.5-9-5.9-9-11.5V9z" className="fill-primary" />
      <path d="M16 9.5l5 2.2v3.9c0 3.2-2.1 5.8-5 6.9z" className="fill-black/25" />
    </svg>
  );
}

const LIVE_TEXT = {
  live: "Live. Changes from Discord and the web show up at once.",
  connecting: "Connecting to live updates…",
  offline: "Live updates are off. The page refreshes when they come back.",
} as const;

/** Green while the SSE stream is open (design "UX outline"). */
export function LiveDot() {
  const status = useLiveStatus();
  return (
    <Tooltip content={LIVE_TEXT[status]}>
      <span tabIndex={0} role="status" data-live-status={status} className="inline-flex h-8 items-center gap-2 rounded-full px-2.5 text-xs font-medium text-muted-foreground">
        <span
          className={cn(
            "size-2 rounded-full",
            status === "live" && "animate-pulse-dot bg-success",
            status === "connecting" && "bg-primary",
            status === "offline" && "bg-muted-foreground/50",
          )}
        />
        <span className="hidden sm:inline">{status === "live" ? "Live" : status === "connecting" ? "Connecting" : "Offline"}</span>
        <span className="sr-only sm:hidden">{LIVE_TEXT[status]}</span>
      </span>
    </Tooltip>
  );
}

export function ThemeToggle() {
  const theme = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  return (
    <Tooltip content={`Switch to ${next} theme`}>
      <Button variant="ghost" size="icon-sm" onClick={() => setTheme(next)} aria-label={`Switch to ${next} theme`}>
        {theme === "dark" ? <Sun /> : <Moon />}
      </Button>
    </Tooltip>
  );
}

export function UserMenu() {
  const { data: user } = useSession();
  const client = useQueryClient();
  const navigate = useNavigate();
  if (!user) return null;
  const signOut = async () => {
    await apiSend("POST", "/auth/logout").catch(() => null);
    client.clear();
    await navigate({ to: "/" });
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="rounded-full transition-[box-shadow] outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Account menu">
        <Avatar src={user.avatarUrl} name={user.username} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel className="text-sm text-foreground">
          Signed in as <span className="font-semibold">{user.username}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void navigate({ to: "/servers" })}>
          <LayoutGrid /> All servers
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void navigate({ to: "/help" })}>
          <BookOpen /> Help
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void signOut()}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
