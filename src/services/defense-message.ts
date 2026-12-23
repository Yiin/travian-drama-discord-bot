import {
  Client,
  TextChannel,
  Message,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  SectionBuilder,
  SeparatorBuilder,
  TextDisplayBuilder,
  MessageFlags,
  time,
  TimestampStyles,
} from "discord.js";
import {
  getGuildDefenseData,
  setGlobalMessageId,
  getGlobalMessageId,
  clearRecentlyCompleted,
  DefenseRequest,
} from "./defense-requests";
import { getScopeConfig } from "../config/guild-config";
import {
  getVillageAt,
  getRallyPointLink,
  SendType,
  getMapLink,
  coordsLink,
  villageLink,
  VillageData,
} from "./map-data";
import {
  REQUEST_DEF_BUTTON_ID,
  SENT_BUTTON_ID,
  STACK_PANEL_EDIT_BUTTON_ID,
} from "./button-handlers/index";
import { cmd, messageUrl } from "../actions/messages";
import { formatTroops, percentOf, progressBar } from "../utils/format";
import { upsertPanel } from "./panel";
import { Scope, scopeKey } from "../config/scope";

export interface LastActionInfo {
  text: string;
  undoId: number;
}

/** Accent colour of the stack panel (Discord red). */
const STACK_ACCENT = 0xda373c;
/**
 * Requests past this count render as plain lines to stay under Discord's
 * 40-component cap: each section costs 4 (separator, section, text, button),
 * the frame costs 10, so 7 sections leave room for the overflow block.
 */
export const MAX_STACK_SECTIONS = 7;

function text(content: string): TextDisplayBuilder {
  return new TextDisplayBuilder().setContent(content);
}

function unixNow(): number {
  return Math.floor(Date.now() / 1000);
}

function toUnix(ms: number): number {
  return Math.floor(ms / 1000);
}

function villageTitle(serverKey: string, request: DefenseRequest, village: VillageData | null, marker: string): string {
  if (!village) return `**${marker}#${request.id}** ${coordsLink(serverKey, request)}`;
  return `**${marker}#${request.id} ·** ${villageLink(serverKey, request, village.villageName, { bold: true })}`;
}

function ownerLine(village: VillageData | null): string {
  if (!village) return "unknown village";
  const alliance = village.allianceName ? ` [${village.allianceName}]` : "";
  return `${village.playerName}${alliance}`;
}

function requestLines(
  serverKey: string,
  request: DefenseRequest,
  village: VillageData | null,
  isFirst: boolean,
): [string, string, string] {
  const marker = isFirst ? "➡️ " : "";
  const line1 = `${villageTitle(serverKey, request, village, marker)} · ${ownerLine(village)}`;
  const line2 = `${progressBar(request.troopsSent, request.troopsNeeded)} **${formatTroops(request.troopsSent)} / ${formatTroops(request.troopsNeeded)}** · ${percentOf(request.troopsSent, request.troopsNeeded)}%`;
  const notePart = request.message ? `${request.message} · ` : "";
  const line3 = `-# ${notePart}asked by <@${request.requesterId}> ${time(toUnix(request.createdAt), TimestampStyles.RelativeTime)}`;
  return [line1, line2, line3];
}

function linkButton(label: string, url: string): ButtonBuilder {
  return new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label).setURL(url);
}

export function buildActionButtons(hasRequests: boolean): ActionRowBuilder<ButtonBuilder> {
  const sentButton = new ButtonBuilder()
    .setCustomId(SENT_BUTTON_ID)
    .setLabel("I sent troops")
    .setStyle(ButtonStyle.Success)
    .setDisabled(!hasRequests);

  const requestButton = new ButtonBuilder()
    .setCustomId(REQUEST_DEF_BUTTON_ID)
    .setLabel("Request stack")
    .setStyle(ButtonStyle.Primary);

  const editButton = new ButtonBuilder()
    .setCustomId(STACK_PANEL_EDIT_BUTTON_ID)
    .setLabel("Edit")
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(!hasRequests);

  return new ActionRowBuilder<ButtonBuilder>().addComponents(sentButton, requestButton, editButton);
}

/** One queue row, ready to render. */
export interface StackEntry {
  /** Section text (three lines). */
  section: string;
  /** Compact text for rows past MAX_STACK_SECTIONS (two lines). */
  compact: string;
  accessory: { label: string; url: string };
}

/** Discord's total text budget across the Text Display components of one message. */
export const PANEL_TEXT_BUDGET = 4000;

function moreLine(hidden: number): string {
  return `-# … and ${hidden} more. Use ${cmd("stack list")} after some complete.`;
}

/**
 * Compose the panel from prepared rows. Pure: no Discord or map lookups, so it
 * can be tested for the 40-component and 4000-character limits.
 * Rows are added in order while they fit; the rest become one "… and N more" line.
 */
export function composeStackPanel(
  entries: StackEntry[],
  header: string,
  footer: string,
): ContainerBuilder {
  const panel = new ContainerBuilder().setAccentColor(STACK_ACCENT);
  panel.addTextDisplayComponents(text(header));

  if (entries.length === 0) {
    panel.addSeparatorComponents(new SeparatorBuilder());
    panel.addTextDisplayComponents(text("Everyone is safe."));
    panel.addActionRowComponents(buildActionButtons(false));
    return panel;
  }

  // Keep room for the "… and N more" line and its newline.
  let budget = PANEL_TEXT_BUDGET - header.length - footer.length - moreLine(entries.length).length - 1;
  let shown = 0;
  const overflow: string[] = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (i < MAX_STACK_SECTIONS) {
      if (entry.section.length > budget) break;
      budget -= entry.section.length;
      panel.addSeparatorComponents(new SeparatorBuilder());
      panel.addSectionComponents(
        new SectionBuilder()
          .addTextDisplayComponents(text(entry.section))
          .setButtonAccessory(linkButton(entry.accessory.label, entry.accessory.url)),
      );
    } else {
      const cost = entry.compact.length + 1;
      if (cost > budget) break;
      budget -= cost;
      overflow.push(entry.compact);
    }
    shown++;
  }

  const hidden = entries.length - shown;
  if (hidden > 0) overflow.push(moreLine(hidden));
  if (overflow.length > 0) {
    panel.addSeparatorComponents(new SeparatorBuilder());
    panel.addTextDisplayComponents(text(overflow.join("\n")));
  }

  panel.addSeparatorComponents(new SeparatorBuilder());
  panel.addTextDisplayComponents(text(footer));
  panel.addActionRowComponents(buildActionButtons(true));
  return panel;
}

/** The live stack panel: one container, one section per request, buttons at the bottom. */
export async function buildStackPanel(scope: Scope): Promise<ContainerBuilder> {
  const data = getGuildDefenseData(scope);
  const config = getScopeConfig(scope);
  if (!config.serverKey) {
    throw new Error("Server key is not set.");
  }
  const serverKey = config.serverKey;

  const open = data.requests.length;
  const header = `## 🛡️ Stack requests · ${open} open · updated ${time(unixNow(), TimestampStyles.RelativeTime)}`;

  const entries: StackEntry[] = [];
  for (let i = 0; i < data.requests.length; i++) {
    const request = data.requests[i];
    const village = await getVillageAt(serverKey, request.x, request.y);
    const [line1, line2, line3] = requestLines(serverKey, request, village, i === 0);
    entries.push({
      section: `${line1}\n${line2}\n${line3}`,
      compact: `${line1}\n${line2}`,
      accessory: village
        ? { label: "Send", url: getRallyPointLink(serverKey, village.targetMapId, SendType.reinforce) }
        : { label: "Map", url: getMapLink(serverKey, request) },
    });
  }

  const completed = data.recentlyCompleted;
  const donePart = completed.length > 0
    ? `✅ Done today: ${completed.map((c) => `(${c.x}|${c.y})`).join(", ")} · `
    : "";
  const footer = `-# ${donePart}Report with the button or ${cmd("stack sent")}`;

  return composeStackPanel(entries, header, footer);
}

/** Link to the live stack panel, when one has been posted. */
export function getStackPanelUrl(scope: Scope): string | undefined {
  const config = getScopeConfig(scope);
  const messageId = getGlobalMessageId(scope);
  if (!config.defenseChannelId || !messageId) return undefined;
  return messageUrl(scope.guildId, config.defenseChannelId, messageId);
}

/**
 * Re-render the stack panel. Edits in place while the panel is the last message
 * in the channel, otherwise re-posts it at the bottom. The optional audit line
 * is posted to the channel first, silently.
 */
export async function updateGlobalMessage(
  client: Client,
  scope: Scope,
  lastAction?: LastActionInfo,
): Promise<Message | null> {
  const config = getScopeConfig(scope);

  if (!config.defenseChannelId) {
    console.error(`[DefenseMessage] No defense channel configured for guild ${scopeKey(scope)}`);
    return null;
  }

  const channel = (await client.channels.fetch(config.defenseChannelId)) as TextChannel | null;
  if (!channel) {
    throw new Error(`Could not fetch defense channel for guild ${scopeKey(scope)}`);
  }

  if (lastAction) {
    await channel.send({
      content: lastAction.text,
      flags: MessageFlags.SuppressNotifications,
      allowedMentions: { parse: [] },
    });
  }

  const panel = await buildStackPanel(scope);
  const { message } = await upsertPanel({
    channel,
    storedMessageId: getGlobalMessageId(scope),
    payload: { components: [panel], allowedMentions: { parse: [] } },
    save: (id) => setGlobalMessageId(scope, id),
  });

  clearRecentlyCompleted(scope);
  return message;
}
