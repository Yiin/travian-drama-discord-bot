import { useState } from "react";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { Check, ChevronDown, LayoutGrid, MoreHorizontal } from "lucide-react";
import { useGuilds } from "@/lib/queries";
import { PAGES, type Page } from "@/lib/pages";
import { useScope } from "@/lib/scope";
import { cn } from "@/lib/utils";
import { BrandMark, LiveDot, ThemeToggle, UserMenu } from "./header-parts";
import { PageLink } from "./page-link";
import { Avatar } from "./ui/avatar";
import { Dialog, DialogContent } from "./ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "./ui/dropdown-menu";

const CONFED_PAGES: Page[] = ["home", "stack", "def-calls", "push", "scout", "stats", "history"];
const GUILD_PAGES: Page[] = ["accounts", "lookup"];
const ADMIN_PAGES: Page[] = ["reminders", "setup"];
const TAB_PAGES: Page[] = ["home", "stack", "def-calls", "push"];

const headerClass = "sticky top-0 z-40 border-b bg-header backdrop-blur-xl backdrop-saturate-150";

/** Header and page frame for pages outside a server (Servers, Help). */
export function SiteShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh">
      <header className={headerClass}>
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4">
          <Link to="/servers" className="flex items-center gap-2.5 rounded-md font-semibold tracking-[-0.01em]">
            <BrandMark />
            Drama
          </Link>
          <div className="flex-1" />
          <ThemeToggle />
          <UserMenu />
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6 sm:py-10">{children}</main>
    </div>
  );
}

/** Header, side nav (desktop) and tab bar (phone) for every page inside a server. */
export function GuildShell({ children }: { children: React.ReactNode }) {
  const scope = useScope();
  const admin = scope?.hints?.isConfigAdmin ?? false;
  return (
    <div className="min-h-dvh lg:pl-60">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r bg-card/40 lg:flex">
        <Link to="/servers" className="flex h-14 shrink-0 items-center gap-2.5 px-5 font-semibold tracking-[-0.01em]">
          <BrandMark />
          Drama
        </Link>
        <nav aria-label="Pages" className="flex flex-1 flex-col gap-5 overflow-y-auto px-3 py-3">
          <NavGroup label={confedName(scope)} pages={CONFED_PAGES} />
          <NavGroup label="Server" pages={GUILD_PAGES} />
          {admin ? <NavGroup label="Admin" pages={ADMIN_PAGES} /> : null}
          <div className="mt-auto">
            <NavGroup pages={["help"]} />
          </div>
        </nav>
      </aside>

      <header className={headerClass}>
        <div className="flex h-14 items-center gap-1.5 px-3 sm:gap-2 sm:px-5">
          <Link to="/servers" className="mr-1 rounded-md lg:hidden" aria-label="All servers">
            <BrandMark />
          </Link>
          <ServerSwitcher />
          <ConfedSwitcher />
          <div className="flex-1" />
          <LiveDot />
          <ThemeToggle />
          <UserMenu />
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-3 pt-4 pb-28 sm:px-5 sm:pt-6 lg:pb-12">{children}</main>
      <TabBar admin={admin} />
    </div>
  );
}

function confedName(scope: ReturnType<typeof useScope>) {
  if (!scope) return "Confed";
  const confed = scope.guild.confeds.find((c) => c.id === scope.confed);
  return scope.guild.confeds.length > 1 ? (confed?.name ?? "Confed") : "Alliance";
}

const navItem =
  "flex h-9 items-center gap-3 rounded-md px-2.5 text-sm text-muted-foreground transition-colors [@media(hover:hover)]:hover:bg-accent [@media(hover:hover)]:hover:text-foreground data-[status=active]:bg-accent data-[status=active]:font-medium data-[status=active]:text-foreground [&[data-status=active]_svg]:text-primary-text";

function NavGroup({ label, pages }: { label?: string; pages: Page[] }) {
  return (
    <div className="grid gap-0.5">
      {label ? <div className="px-2.5 pb-1 text-[11px] font-semibold tracking-wider text-muted-foreground/80 uppercase">{label}</div> : null}
      {pages.map((page) => {
        const { icon: Icon, label: text } = PAGES[page];
        return (
          <PageLink key={page} page={page} className={navItem}>
            <Icon className="size-4 shrink-0" />
            {text}
          </PageLink>
        );
      })}
    </div>
  );
}

function ServerSwitcher() {
  const scope = useScope();
  const { data: guilds = [] } = useGuilds();
  const navigate = useNavigate();
  if (!scope) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex h-9 min-w-0 items-center gap-2 rounded-md px-1.5 text-sm font-semibold outline-none [@media(hover:hover)]:hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent">
        <Avatar src={scope.guild.iconUrl} name={scope.guild.name} square className="size-6 rounded-md text-[10px]" />
        {/* With a confed switcher next to it there is no room for the name on a phone; the icon stays. */}
        <span className={cn("max-w-[9rem] truncate sm:max-w-[16rem]", scope.guild.confeds.length > 1 && "max-sm:sr-only")}>{scope.guild.name}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>Your servers</DropdownMenuLabel>
        {guilds.map((g) => (
          <DropdownMenuItem key={g.id} onSelect={() => void navigate({ to: "/g/$guild", params: { guild: g.id } })}>
            <Avatar src={g.iconUrl} name={g.name} square className="size-6 rounded-md text-[10px]" />
            <span className="flex-1 truncate">{g.name}</span>
            {g.id === scope.guild.id ? <Check className="text-primary-text!" /> : null}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void navigate({ to: "/servers" })}>
          <LayoutGrid /> All servers
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Hidden when the server has one confed (design "UX outline"). Keeps the current page when switching. */
function ConfedSwitcher() {
  const scope = useScope();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  if (!scope || scope.guild.confeds.length < 2) return null;
  const current = scope.guild.confeds.find((c) => c.id === scope.confed);
  const switchTo = (confed: string) => {
    const rest = pathname.split("/").slice(3);
    // On a confed page keep the page; on a server-wide page go to that confed's home.
    const scoped = rest.length > 0 && !(rest[0] in PAGES && PAGES[rest[0] as Page].scope === "guild");
    const tail = scoped ? rest.slice(1).join("/") : "";
    void navigate({ to: `/g/${scope.guild.id}/${confed}${tail ? `/${tail}` : ""}` as "/" });
  };
  return (
    <>
      <span aria-hidden className="text-muted-foreground/50">/</span>
      <DropdownMenu>
        <DropdownMenuTrigger className="flex h-9 min-w-0 items-center gap-1.5 rounded-md px-2 text-sm font-medium outline-none [@media(hover:hover)]:hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent">
          <span className="size-2 shrink-0 rounded-full bg-primary" />
          <span className="max-w-[8rem] truncate sm:max-w-[12rem]">{current?.name ?? "Confed"}</span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuLabel>Confed</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={scope.confed} onValueChange={switchTo}>
            {scope.guild.confeds.map((c) => (
              <DropdownMenuRadioItem key={c.id} value={c.id}>
                {c.name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

const tabItem =
  "flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-medium text-muted-foreground transition-colors active:bg-accent data-[status=active]:text-foreground [&[data-status=active]_svg]:text-primary-text";

/** Phone navigation: the four pages used most, and everything else under More. */
function TabBar({ admin }: { admin: boolean }) {
  const [more, setMore] = useState(false);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const rest = [...CONFED_PAGES.filter((p) => !TAB_PAGES.includes(p)), ...GUILD_PAGES, ...(admin ? ADMIN_PAGES : []), "help" as Page];
  const moreActive = rest.some((p) => p !== "home" && pathname.endsWith(`/${p}`));
  return (
    <nav
      aria-label="Pages"
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-header pb-[env(safe-area-inset-bottom)] backdrop-blur-xl backdrop-saturate-150 lg:hidden"
    >
      <div className="mx-auto flex max-w-lg gap-1 px-2 py-1.5">
        {TAB_PAGES.map((page) => {
          const { icon: Icon, short } = PAGES[page];
          return (
            <PageLink key={page} page={page} className={tabItem}>
              <Icon className="size-5" />
              {short}
            </PageLink>
          );
        })}
        <button type="button" onClick={() => setMore(true)} className={cn(tabItem, moreActive && "text-foreground [&_svg]:text-primary-text")} aria-haspopup="dialog">
          <MoreHorizontal className="size-5" />
          More
        </button>
      </div>
      <Dialog open={more} onOpenChange={setMore}>
        <DialogContent title="More pages">
          <div className="grid grid-cols-3 gap-2" onClick={(e) => (e.target as HTMLElement).closest("a") && setMore(false)}>
            {rest.map((page) => {
              const { icon: Icon, label } = PAGES[page];
              return (
                <PageLink
                  key={page}
                  page={page}
                  className="flex flex-col items-center gap-2 rounded-lg border bg-card px-2 py-3 text-center text-xs font-medium active:bg-accent data-[status=active]:border-ring/60 [&[data-status=active]_svg]:text-primary-text"
                >
                  <Icon className="size-5 text-muted-foreground" />
                  {label}
                </PageLink>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>
    </nav>
  );
}
