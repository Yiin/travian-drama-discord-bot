import { Fragment } from "react";
import { Link } from "@tanstack/react-router";
import type { Mentions } from "@/lib/api";
import { parseDiscordMarkdown, type Inline } from "@/lib/discord-markdown";
import { commandPage, pageHref } from "@/lib/pages";
import { useScope } from "@/lib/scope";
import { formatDiscordTimestamp, useNow } from "@/lib/time";
import { cn } from "@/lib/utils";

const pill = "rounded-[4px] px-1 py-px font-medium whitespace-nowrap";

/**
 * Renders the Discord markdown the actions write, so the web says exactly what
 * the bot says. Command mentions become links to the matching web page.
 */
export function DiscordText({ text, mentions, className }: { text: string; mentions?: Mentions; className?: string }) {
  const lines = parseDiscordMarkdown(text);
  return (
    <div className={cn("leading-relaxed break-words", className)}>
      {lines.map((line, i) => {
        const body = <Nodes nodes={line.children} mentions={mentions} />;
        if (line.kind === "subtext") return <div key={i} className="text-xs text-muted-foreground">{body}</div>;
        if (line.kind === "quote")
          return (
            <div key={i} className="border-l-3 border-border pl-2.5">
              {body}
            </div>
          );
        return <div key={i} className={line.children.length === 0 ? "h-2" : undefined}>{body}</div>;
      })}
    </div>
  );
}

function Nodes({ nodes, mentions }: { nodes: Inline[]; mentions?: Mentions }) {
  return (
    <>
      {nodes.map((node, i) => (
        <Fragment key={i}>
          <Node node={node} mentions={mentions} />
        </Fragment>
      ))}
    </>
  );
}

function Node({ node, mentions }: { node: Inline; mentions?: Mentions }) {
  const scope = useScope();
  switch (node.type) {
    case "text":
      return <>{node.text}</>;
    case "bold":
      return <strong className="font-semibold"><Nodes nodes={node.children} mentions={mentions} /></strong>;
    case "italic":
      return <em><Nodes nodes={node.children} mentions={mentions} /></em>;
    case "underline":
      return <u><Nodes nodes={node.children} mentions={mentions} /></u>;
    case "strike":
      return <s><Nodes nodes={node.children} mentions={mentions} /></s>;
    case "code":
      return <code className="rounded bg-muted px-1 py-px font-mono text-[0.85em]">{node.text}</code>;
    case "link":
      return (
        <a href={node.url} target="_blank" rel="noreferrer" className="text-info underline-offset-2 hover:underline">
          <Nodes nodes={node.children} mentions={mentions} />
        </a>
      );
    case "user":
      return <span className={cn(pill, "bg-info-soft text-info")}>@{mentions?.users[node.id] ?? "unknown user"}</span>;
    case "role": {
      const role = mentions?.roles[node.id];
      const color = role && role.color !== "#000000" ? role.color : undefined;
      return (
        <span
          className={cn(pill, !color && "bg-info-soft text-info")}
          style={color ? { color, backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)` } : undefined}
        >
          @{role?.name ?? "unknown role"}
        </span>
      );
    }
    case "channel": {
      const name = mentions?.channels[node.id] ?? "unknown channel";
      const href = scope ? `https://discord.com/channels/${scope.guild.id}/${node.id}` : undefined;
      return href ? (
        <a href={href} target="_blank" rel="noreferrer" className={cn(pill, "bg-info-soft text-info hover:underline")} title="Open in Discord">
          #{name}
        </a>
      ) : (
        <span className={cn(pill, "bg-info-soft text-info")}>#{name}</span>
      );
    }
    case "command": {
      const page = commandPage(node.path);
      if (!page) return <code className="rounded bg-muted px-1 py-px font-mono text-[0.85em]">/{node.path}</code>;
      return (
        <Link
          to={pageHref(page, scope?.guild.id, scope?.confed)}
          className={cn(pill, "bg-info-soft text-info hover:underline")}
          title={`/${node.path} on the web`}
        >
          /{node.path}
        </Link>
      );
    }
    case "timestamp":
      return <Timestamp unix={node.unix} style={node.style} />;
    case "emoji":
      return (
        <img
          src={`https://cdn.discordapp.com/emojis/${node.id}.${node.animated ? "gif" : "webp"}?size=44`}
          alt={`:${node.name}:`}
          title={`:${node.name}:`}
          className="inline-block size-[1.25em] align-[-0.25em]"
        />
      );
  }
}

function Timestamp({ unix, style }: { unix: number; style: string }) {
  const now = useNow();
  return (
    <time dateTime={new Date(unix * 1000).toISOString()} className="rounded bg-muted px-1 py-px">
      {formatDiscordTimestamp(unix, style, now)}
    </time>
  );
}
