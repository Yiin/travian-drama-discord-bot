import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  escapeMarkdown,
} from "discord.js";
import { ACCOUNT_LINK_BUTTON_PREFIX } from "../actions/messages";
import { getScopeConfig } from "../config/guild-config";
import type { Scope } from "../config/scope";
import { SCOUT_FROM_SELECT_ID, SCOUT_GOING_BUTTON_ID } from "./button-handlers/scout-ids";
import {
  coordsLink,
  getRallyPointLink,
  getTribeName,
  getVillageAt,
  getVillagesByPlayerName,
  SCOUT_UNITS,
  SendType,
  villageLink,
  type VillageData,
} from "./map-data";
import { getAccountForUser, getScoutVillage } from "./player-accounts";
import type { ScoutRequest } from "./scout-requests";

/** One link button each. The game lets the player change the number before sending. */
const SCOUT_COUNTS = [1, 10, 50, 100, 500];
const MAX_SELECT_OPTIONS = 25;

/** Straight-line distance; it only sorts the list, so the map's wrap-around edge is ignored. */
function distance(from: { x: number; y: number }, to: { x: number; y: number }): number {
  return Math.hypot(from.x - to.x, from.y - to.y);
}

function text(content: string): TextDisplayBuilder {
  return new TextDisplayBuilder().setContent(content);
}

function goingButton(messageId: string): ButtonBuilder {
  return new ButtonBuilder()
    .setCustomId(`${SCOUT_GOING_BUTTON_ID}:${messageId}`)
    .setLabel("I'm going")
    .setStyle(ButtonStyle.Primary);
}

function row(...buttons: ButtonBuilder[]): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons);
}

/** The private answer to `Send scouts`: links into the game for this user's own village and tribe. */
export async function buildScoutSendMenu(scope: Scope, request: ScoutRequest, messageId: string, userId: string) {
  const { serverKey } = getScopeConfig(scope);
  const target = serverKey ? await getVillageAt(serverKey, request.x, request.y) : null;
  const menu = new ContainerBuilder();
  const payload = { components: [menu], flags: MessageFlags.IsComponentsV2 as const };
  if (!serverKey || !target) {
    menu.addTextDisplayComponents(text("⚠️ **This village is not on the map any more.**"));
    return payload;
  }

  menu.addTextDisplayComponents(text(`### 🔭 Scout ${villageLink(serverKey, target, target.villageName)}`));

  const accountName = getAccountForUser(scope.guildId, userId);
  const villages = accountName ? await getVillagesByPlayerName(serverKey, accountName) : [];
  const nearest = villages
    .filter((village) => SCOUT_UNITS[village.tribe])
    .sort((a, b) => distance(a, target) - distance(b, target));
  if (nearest.length === 0) {
    const why = accountName
      ? `**${escapeMarkdown(accountName)}** is not on the map yet. Check the name, or wait for tomorrow's map.`
      : "Link your in-game account and this button fills in your scouts too.";
    menu.addTextDisplayComponents(text(why)).addActionRowComponents(
      row(
        new ButtonBuilder()
          .setStyle(ButtonStyle.Link)
          .setLabel("Open Send troops")
          .setURL(getRallyPointLink(serverKey, target.targetMapId, SendType.attack)),
        new ButtonBuilder().setCustomId(ACCOUNT_LINK_BUTTON_PREFIX).setLabel("Link account").setStyle(ButtonStyle.Secondary),
        goingButton(messageId),
      ),
    );
    return payload;
  }

  const picked = getScoutVillage(scope.guildId, userId);
  const from = nearest.find((village) => village.villageId === picked) ?? nearest[0];
  const unit = SCOUT_UNITS[from.tribe];
  menu.addTextDisplayComponents(
    text(`From **${escapeMarkdown(from.villageName)}** ${coordsLink(serverKey, from)}. How many ${unit.name}?`),
  );
  menu.addActionRowComponents(
    row(
      ...SCOUT_COUNTS.map((count) =>
        new ButtonBuilder()
          .setStyle(ButtonStyle.Link)
          .setLabel(String(count))
          .setURL(
            getRallyPointLink(serverKey, target.targetMapId, SendType.attack, {
              villageId: from.villageId,
              troops: { slot: unit.slot, count },
            }),
          ),
      ),
    ),
  );
  if (nearest.length > 1) {
    menu.addActionRowComponents(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(villageSelect(nearest, from, target, messageId)),
    );
  }
  menu.addTextDisplayComponents(text("-# Opens the game with everything filled in. You confirm the send there."));
  menu.addActionRowComponents(row(goingButton(messageId)));
  return payload;
}

/** The nearest villages; the chosen one stays in the list when it is farther than those. */
function villageSelect(
  nearest: VillageData[],
  from: VillageData,
  target: VillageData,
  messageId: string,
): StringSelectMenuBuilder {
  let listed = nearest.slice(0, MAX_SELECT_OPTIONS);
  if (!listed.includes(from)) listed = [...listed.slice(0, -1), from];
  return new StringSelectMenuBuilder()
    .setCustomId(`${SCOUT_FROM_SELECT_ID}:${messageId}`)
    .setPlaceholder("Send from another village")
    .addOptions(
      listed.map((village) => ({
        label: village.villageName.trim().slice(0, 100) || `(${village.x}|${village.y})`,
        description: `(${village.x}|${village.y}) · ${distance(village, target).toFixed(1)} fields · ${getTribeName(village.tribe)}`,
        value: String(village.villageId),
        default: village === from,
      })),
    );
}
