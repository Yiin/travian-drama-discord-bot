import {
  Activity,
  BarChart3,
  BookOpen,
  Clock,
  Crosshair,
  Home,
  Layers,
  Search,
  Settings,
  Shield,
  Truck,
  Users,
  type LucideIcon,
} from "lucide-react";

/** Every page in the design's UX table. Scoped pages sit under a confed, guild pages under the server. */
export type ScopedPage = "home" | "stack" | "def-calls" | "push" | "scout" | "stats" | "history";
export type GuildPage = "accounts" | "lookup" | "reminders" | "setup";
export type Page = ScopedPage | GuildPage | "help";

export interface PageMeta {
  label: string;
  short: string;
  icon: LucideIcon;
  scope: "confed" | "guild" | "site";
  /** Only shown to config admins (`isConfigAdmin` hint). */
  admin?: boolean;
}

export const PAGES: Record<Page, PageMeta> = {
  home: { label: "Home", short: "Home", icon: Home, scope: "confed" },
  stack: { label: "Stack queue", short: "Stack", icon: Layers, scope: "confed" },
  "def-calls": { label: "Def calls", short: "Def", icon: Shield, scope: "confed" },
  push: { label: "Pushes", short: "Push", icon: Truck, scope: "confed" },
  scout: { label: "Scouts", short: "Scout", icon: Crosshair, scope: "confed" },
  stats: { label: "Stats", short: "Stats", icon: BarChart3, scope: "confed" },
  history: { label: "History", short: "History", icon: Clock, scope: "confed" },
  accounts: { label: "Accounts", short: "Accounts", icon: Users, scope: "guild" },
  lookup: { label: "Lookup", short: "Lookup", icon: Search, scope: "guild" },
  reminders: { label: "Reminders", short: "Reminders", icon: Activity, scope: "guild", admin: true },
  setup: { label: "Setup", short: "Setup", icon: Settings, scope: "guild", admin: true },
  help: { label: "Help", short: "Help", icon: BookOpen, scope: "site" },
};

/** The URL of a page. Scoped pages need a confed; guild and site pages ignore it. */
export function pageHref(page: Page, guildId?: string, confed?: string): string {
  const meta = PAGES[page];
  if (meta.scope === "site" || !guildId) return page === "help" ? "/help" : "/servers";
  if (meta.scope === "guild") return `/g/${guildId}/${page}`;
  return `/g/${guildId}/${confed ?? "main"}${page === "home" ? "" : `/${page}`}`;
}

/** The web page for each slash command, so command mentions in action text become links. */
const COMMAND_PAGES: Record<string, Page> = {
  stack: "stack",
  def: "def-calls",
  push: "push",
  scout: "scout",
  account: "accounts",
  sitter: "accounts",
  lookup: "lookup",
  stats: "stats",
  undo: "history",
  setup: "setup",
  permissions: "setup",
  reminder: "reminders",
  help: "help",
};

export function commandPage(path: string): Page | undefined {
  return COMMAND_PAGES[path.trim().split(/\s+/)[0]];
}

/** The router path for a page, with `$guild` and `$confed` params. */
export function pageRoute(page: Page): string {
  const meta = PAGES[page];
  if (meta.scope === "site") return "/help";
  if (meta.scope === "guild") return `/g/$guild/${page}`;
  return page === "home" ? "/g/$guild/$confed" : `/g/$guild/$confed/${page}`;
}

/** `?new=1` on a request page opens its "new request" dialog (the Server home quick buttons use it). */
export interface NewRequestSearch {
  new?: true;
}
export function validateNewRequest(search: Record<string, unknown>): NewRequestSearch {
  const value = search.new;
  return value === true || value === 1 || value === "1" || value === "true" ? { new: true } : {};
}
