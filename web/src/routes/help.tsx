import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Search, SearchX } from "lucide-react";
import { SiteShell } from "@/components/app-shell";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/states";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import help from "@/generated/help.json";
import { commandPage, pageHref, PAGES } from "@/lib/pages";
import { guildsQuery, useSession } from "@/lib/queries";
import { lastConfed, lastGuildId } from "@/lib/scope";

/** The bot's command reference (`helpReference()` in `src/services/help.ts`), with the web page for each command. */
export const Route = createFileRoute("/help")({
  component: Help,
});

type Topic = (typeof help.topics)[number];

function matches(topic: Topic, query: string): Topic | null {
  if (!query) return topic;
  const q = query.toLowerCase();
  const commands = topic.commands
    .map((command) => {
      if (`/${command.name} ${command.summary}`.toLowerCase().includes(q)) return command;
      const subcommands = command.subcommands.filter((sub) => `/${sub.path} ${sub.description}`.toLowerCase().includes(q));
      return subcommands.length ? { ...command, subcommands } : null;
    })
    .filter((c) => c !== null);
  return commands.length ? { ...topic, commands } : null;
}

function Help() {
  const [query, setQuery] = useState("");
  const { data: user } = useSession();
  const { data: guilds } = useQuery({ ...guildsQuery, enabled: !!user });
  // Link each command to its page in the server the viewer used last.
  const guild = guilds?.find((g) => g.id === lastGuildId()) ?? guilds?.[0];
  const confed = guild ? lastConfed(guild) : undefined;
  const topics = useMemo(() => help.topics.map((t) => matches(t, query.trim())).filter((t) => t !== null), [query]);

  return (
    <SiteShell>
      <PageHeader title="Help" description="Every bot command, and where to do the same thing on the web." />
      <div className="sticky top-14 z-10 -mx-4 mb-6 grid gap-3 bg-background/85 px-4 py-3 backdrop-blur-md">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search commands"
            aria-label="Search commands"
            className="pl-9"
          />
        </div>
        {query ? null : (
          <nav aria-label="Topics" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
            {help.topics.map((topic) => (
              <a
                key={topic.id}
                href={`#${topic.id}`}
                className="shrink-0 rounded-full border bg-card px-3 py-1 text-[13px] font-medium text-muted-foreground transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [@media(hover:hover)]:hover:text-foreground"
              >
                {topic.label}
              </a>
            ))}
          </nav>
        )}
      </div>

      {topics.length === 0 ? (
        <EmptyState icon={SearchX} title="No command matches">
          Try a shorter word, like “stack” or “sent”.
        </EmptyState>
      ) : (
        <div className="grid gap-10">
          {topics.map((topic) => (
            <section key={topic.id} id={topic.id} className="grid scroll-mt-40 gap-3">
              <div className="grid gap-1">
                <h2 className="text-lg font-semibold tracking-[-0.01em]">{topic.label}</h2>
                <p className="text-sm text-muted-foreground">{topic.blurb}</p>
              </div>
              {topic.commands.map((command) => {
                const page = commandPage(command.name);
                return (
                  <Card key={command.name} className="overflow-hidden">
                    <div className="flex flex-wrap items-start gap-x-4 gap-y-2 border-b bg-muted/30 px-4 py-3">
                      <div className="grid min-w-0 flex-1 gap-0.5">
                        <code className="font-mono text-[15px] font-semibold">/{command.name}</code>
                        <p className="text-sm text-muted-foreground">{command.summary}</p>
                      </div>
                      {page && page !== "help" && guild ? (
                        <Link
                          to={pageHref(page, guild.id, confed)}
                          className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-[13px] font-medium text-primary-text transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [@media(hover:hover)]:hover:bg-accent"
                        >
                          Open {PAGES[page].label} <ArrowUpRight className="size-4" />
                        </Link>
                      ) : null}
                    </div>
                    <dl className="divide-y">
                      {command.subcommands.map((sub) => (
                        <div key={sub.path} className="grid gap-0.5 px-4 py-2.5 sm:grid-cols-[minmax(12rem,16rem)_1fr] sm:gap-4">
                          <dt>
                            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[13px]">/{sub.path}</code>
                          </dt>
                          <dd className="text-sm text-muted-foreground">{sub.description}</dd>
                        </div>
                      ))}
                    </dl>
                  </Card>
                );
              })}
            </section>
          ))}
        </div>
      )}
    </SiteShell>
  );
}
