import { useState } from "react";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Crosshair, Layers, Shield, Truck } from "lucide-react";
import { DiscordLogo } from "@/components/discord-logo";
import { BrandMark, ThemeToggle } from "@/components/header-parts";
import { Countdown } from "@/components/time-display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { apiSend } from "@/lib/api";
import { safeNext } from "@/lib/auth";
import { formatTroops } from "@/lib/format";
import { sessionQuery } from "@/lib/queries";

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): { next?: string } => ({ next: safeNext(search.next) }),
  beforeLoad: async ({ context, search }) => {
    const user = await context.queryClient.ensureQueryData(sessionQuery);
    if (user) throw redirect({ to: search.next ?? "/servers" });
  },
  component: SignIn,
});

const FEATURES = [
  { icon: Layers, text: "Stack queue with one-tap send" },
  { icon: Shield, text: "Def calls with live countdowns" },
  { icon: Truck, text: "Resource pushes and who sent what" },
  { icon: Crosshair, text: "Scout requests and reports" },
];

function SignIn() {
  const { next } = Route.useSearch();
  const login = `/auth/login${next ? `?next=${encodeURIComponent(next)}` : ""}`;
  return (
    <div className="relative min-h-dvh overflow-hidden">
      <MapGrid />
      <header className="relative mx-auto flex h-16 max-w-6xl items-center gap-2.5 px-5 font-semibold tracking-[-0.01em]">
        <BrandMark />
        Drama
        <div className="flex-1" />
        <ThemeToggle />
      </header>
      <main className="relative mx-auto grid max-w-6xl items-center gap-12 px-5 pt-8 pb-16 sm:pt-16 lg:grid-cols-[1.1fr_1fr] lg:gap-16 lg:pt-24">
        <div className="grid gap-7">
          <div className="grid gap-4">
            <h1 className="text-[2.1rem] leading-[1.08] font-semibold tracking-[-0.035em] text-balance sm:text-5xl">
              Your alliance's defense, <span className="text-primary-text">on any screen.</span>
            </h1>
            <p className="max-w-lg text-base text-pretty text-muted-foreground sm:text-lg">
              Everything the Drama bot does in Discord, on a page built for it. Same data, same rules, updated live.
            </p>
          </div>
          <ul className="grid gap-2.5 sm:grid-cols-2">
            {FEATURES.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-center gap-2.5 text-sm">
                <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-gold-soft text-primary-text">
                  <Icon className="size-4" />
                </span>
                {text}
              </li>
            ))}
          </ul>
          <div className="grid gap-3 sm:max-w-sm">
            <Button asChild variant="discord" size="lg" className="w-full">
              <a href={login}>
                <DiscordLogo className="size-5!" /> Sign in with Discord
              </a>
            </Button>
            <p className="text-xs text-muted-foreground">We only read your Discord name and avatar. Your servers and roles come from the bot.</p>
            {import.meta.env.DEV ? <DevLogin next={next} /> : null}
          </div>
        </div>
        <PreviewCard />
      </main>
    </div>
  );
}

/** A faint map grid behind the page, fading out from the top. */
function MapGrid() {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 opacity-60 [mask-image:radial-gradient(ellipse_70%_60%_at_70%_20%,black,transparent)] dark:opacity-40"
      style={{
        backgroundImage: "linear-gradient(var(--border) 1px, transparent 1px), linear-gradient(90deg, var(--border) 1px, transparent 1px)",
        backgroundSize: "44px 44px",
      }}
    />
  );
}

/** What a def call looks like in the app. Decoration, hidden from screen readers. */
function PreviewCard() {
  const [landing] = useState(() => Date.now() + 42 * 60_000 + 9_000);
  return (
    <div aria-hidden className="relative mx-auto w-full max-w-md select-none">
      <div className="absolute -inset-6 rounded-[28px] bg-primary/10 blur-2xl" />
      <div className="relative grid gap-3 rounded-xl border bg-card p-4 shadow-pop">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Shield className="size-4 text-primary-text" /> Def call #12
          </div>
          <Badge tone="open">Open</Badge>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="rounded bg-muted px-1.5 py-px font-mono text-xs text-muted-foreground">(14|-30)</span>
          <span className="font-medium">Fort Lark</span>
          <span className="text-muted-foreground">· Ivy</span>
        </div>
        <div className="flex items-baseline justify-between text-sm">
          <span className="text-muted-foreground">Lands 21:47</span>
          <Countdown at={landing} />
        </div>
        <div className="grid gap-1.5">
          <Progress sent={18250} needed={30000} />
          <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
            <span>
              {formatTroops(18250)} / {formatTroops(30000)} troops
            </span>
            <span>61%</span>
          </div>
        </div>
        <div className="grid gap-1.5 border-t pt-3 text-sm">
          {[
            ["Kestrel", 9000],
            ["Bram", 6250],
            ["Rook", 3000],
          ].map(([name, troops]) => (
            <div key={name} className="flex justify-between">
              <span>{name}</span>
              <span className="text-muted-foreground tabular-nums">{formatTroops(troops as number)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Dev builds only: sign in as a seeded user from `src/web/dev-fixtures.ts` (`POST /auth/dev-login`). */
function DevLogin({ next }: { next?: string }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const users = { plain: "400000000000000001", requester: "400000000000000002", manager: "400000000000000003", admin: "400000000000000004" };
  const signIn = async (userId: string) => {
    await apiSend("POST", "/auth/dev-login", { userId });
    await client.invalidateQueries({ queryKey: ["session"] });
    await navigate({ to: next ?? "/servers" });
  };
  return (
    <div className="mt-2 grid gap-2 rounded-lg border border-dashed p-3">
      <span className="text-xs font-medium text-muted-foreground">Dev sign-in</span>
      <div className="flex flex-wrap gap-1.5">
        {Object.entries(users).map(([name, id]) => (
          <Button key={id} size="sm" variant="outline" onClick={() => void signIn(id)}>
            {name}
          </Button>
        ))}
      </div>
    </div>
  );
}
