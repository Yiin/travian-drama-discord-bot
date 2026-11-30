/**
 * A parser for the Discord markdown the actions write (`src/actions/messages.ts`):
 * bold, italic, underline, strike, inline code, masked links, user, role and
 * channel mentions, command mentions, timestamps, custom emoji and `-#` subtext.
 * It returns a tree; `<DiscordText>` renders it.
 */

export type Inline =
  | { type: "text"; text: string }
  | { type: "bold" | "italic" | "underline" | "strike"; children: Inline[] }
  | { type: "code"; text: string }
  | { type: "link"; url: string; children: Inline[] }
  | { type: "user" | "role" | "channel"; id: string }
  | { type: "command"; path: string }
  | { type: "timestamp"; unix: number; style: string }
  | { type: "emoji"; id: string; name: string; animated: boolean };

export interface Line {
  kind: "text" | "subtext" | "quote";
  children: Inline[];
}

interface Rule {
  re: RegExp;
  build(m: RegExpExecArray): Inline;
}

const nested = (type: "bold" | "italic" | "underline" | "strike") => (m: RegExpExecArray) => ({ type, children: parseInline(m[1]) }) as Inline;

/** Earlier rules win when two match at the same index. */
const RULES: Rule[] = [
  { re: /`([^`\n]+)`/y, build: (m) => (/^\/[a-z-]+( [a-z-]+){0,2}$/.test(m[1]) ? { type: "command", path: m[1].slice(1) } : { type: "code", text: m[1] }) },
  { re: /<\/([\w-]+(?: [\w-]+){0,2}):\d+>/y, build: (m) => ({ type: "command", path: m[1] }) },
  { re: /<@!?(\d+)>/y, build: (m) => ({ type: "user", id: m[1] }) },
  { re: /<@&(\d+)>/y, build: (m) => ({ type: "role", id: m[1] }) },
  { re: /<#(\d+)>/y, build: (m) => ({ type: "channel", id: m[1] }) },
  { re: /<t:(-?\d+)(?::([tTdDfFR]))?>/y, build: (m) => ({ type: "timestamp", unix: Number(m[1]), style: m[2] ?? "f" }) },
  { re: /<(a?):(\w+):(\d+)>/y, build: (m) => ({ type: "emoji", animated: m[1] === "a", name: m[2], id: m[3] }) },
  { re: /\[([^\]\n]+)\]\(<?(https?:\/\/[^\s)>]+)>?\)/y, build: (m) => ({ type: "link", url: m[2], children: parseInline(m[1]) }) },
  { re: /<(https?:\/\/[^\s>]+)>/y, build: (m) => ({ type: "link", url: m[1], children: [{ type: "text", text: m[1] }] }) },
  { re: /\*\*(.+?)\*\*(?!\*)/sy, build: nested("bold") },
  { re: /__(.+?)__(?!_)/sy, build: nested("underline") },
  { re: /~~(.+?)~~/sy, build: nested("strike") },
  { re: /\*(?!\s)(.+?)(?<!\s)\*/sy, build: nested("italic") },
  { re: /\b_(?!\s)(.+?)(?<!\s)_\b/sy, build: nested("italic") },
];

const TRIGGER = /[`<\[*_~]/g;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let plain = "";
  let i = 0;
  const flush = () => {
    if (plain) out.push({ type: "text", text: plain });
    plain = "";
  };
  while (i < text.length) {
    TRIGGER.lastIndex = i;
    const next = TRIGGER.exec(text);
    if (!next) break;
    plain += text.slice(i, next.index);
    i = next.index;
    let matched = false;
    for (const rule of RULES) {
      rule.re.lastIndex = i;
      const m = rule.re.exec(text);
      if (!m) continue;
      flush();
      out.push(rule.build(m));
      i += m[0].length;
      matched = true;
      break;
    }
    if (!matched) {
      // A backslash-free trigger that starts nothing: keep it as text.
      plain += text[i];
      i++;
    }
  }
  plain += text.slice(i);
  flush();
  return out;
}

export function parseDiscordMarkdown(text: string): Line[] {
  return text.split("\n").map((raw) => {
    if (raw.startsWith("-# ")) return { kind: "subtext", children: parseInline(raw.slice(3)) };
    if (raw.startsWith("> ")) return { kind: "quote", children: parseInline(raw.slice(2)) };
    return { kind: "text", children: parseInline(raw) };
  });
}

/** The text with all markup removed, for `title` attributes and screen-reader labels. */
export function plainText(nodes: Inline[]): string {
  return nodes
    .map((n) => {
      switch (n.type) {
        case "text":
        case "code":
          return n.text;
        case "command":
          return `/${n.path}`;
        case "emoji":
          return `:${n.name}:`;
        case "timestamp":
          return new Date(n.unix * 1000).toISOString();
        case "user":
        case "role":
        case "channel":
          return n.id;
        default:
          return plainText(n.children);
      }
    })
    .join("");
}
