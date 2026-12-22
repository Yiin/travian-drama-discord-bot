import { checkUndoPermission } from "../actions/permissions";
import type { ActionContext } from "../actions/types";
import { getActionDescription, getRecentActions, type Action } from "../services/action-history";
import { getAllRequests as getDefCalls, type DefCallRequest } from "../services/def-calls";
import { getGuildDefenseData } from "../services/defense-requests";
import { getMapLink, getRallyPointLink, getVillageAt, SendType } from "../services/map-data";
import { getAccountForUser, getGuildPlayerData } from "../services/player-accounts";
import { getAllPushRequests, type PushRequest } from "../services/push-requests";
import { formatScoutId, getAllScoutRequests, type ScoutRequest } from "../services/scout-requests";

/**
 * Read models for the request pages of the web dashboard. Every row comes from
 * the same store the Discord panels render, filtered the same way.
 */

export interface Village {
  villageName: string;
  playerName: string;
  allianceName: string;
  population: number;
  targetMapId: number;
  /** Opens the send-troops screen in game, as the Discord `Send` button does. */
  rallyUrl: string;
}

/** Village at the coordinates from the map snapshot, or null when unknown or the map is not loaded. */
async function villageAt(serverKey: string | undefined, x: number, y: number, sendType: SendType): Promise<Village | null> {
  if (!serverKey) return null;
  const village = await getVillageAt(serverKey, x, y).catch(() => null);
  if (!village) return null;
  return {
    villageName: village.villageName,
    playerName: village.playerName,
    allianceName: village.allianceName,
    population: village.population,
    targetMapId: village.targetMapId,
    rallyUrl: getRallyPointLink(serverKey, village.targetMapId, sendType),
  };
}

/** Rows with their village and a map link (the link needs only the server key, so it is there even when the village is unknown). */
function withVillages<T extends { x: number; y: number }>(serverKey: string | undefined, rows: T[], sendType: SendType = SendType.reinforce) {
  return Promise.all(
    rows.map(async (row) => ({
      ...row,
      village: await villageAt(serverKey, row.x, row.y, sendType),
      mapUrl: serverKey ? getMapLink(serverKey, row) : null,
    }))
  );
}

function threadUrl(guildId: string, channelId: string | undefined): string | null {
  return channelId ? `https://discord.com/channels/${guildId}/${channelId}` : null;
}

// --- Stack queue ---

/** The queue in panel order (position 1 first), plus the recently completed list. */
export async function getStackQueue(context: ActionContext) {
  const data = getGuildDefenseData(context.scope);
  const requests = data.requests.map((r, i) => ({ ...r, note: r.message, position: i + 1 }));
  return {
    requests: await withVillages(context.config.serverKey, requests),
    recentlyCompleted: data.recentlyCompleted.map((r) => ({ ...r, mapUrl: context.config.serverKey ? getMapLink(context.config.serverKey, r) : null })),
  };
}

// --- Def calls ---

export type DefCallStatus = "open" | "landed" | "closed";
export const DEF_CALL_STATUSES = ["open", "landed", "closed"] as const;

/** The card state: closed wins, then landed, else open (fulfilled calls are still open). */
export function defCallStatus(call: DefCallRequest): DefCallStatus {
  if (call.closed) return "closed";
  return call.landed ? "landed" : "open";
}

function defCallRow(guildId: string, call: DefCallRequest) {
  return {
    id: call.id,
    x: call.x,
    y: call.y,
    status: defCallStatus(call),
    landingAt: call.landingAt,
    note: call.comment ?? null,
    limit: call.troopsNeeded ?? null,
    troopsSent: call.troopsSent,
    requesterId: call.requesterId,
    requesterAccount: call.requesterAccount,
    createdAt: call.createdAt,
    contributors: call.contributors,
    threadUrl: threadUrl(guildId, call.channelId),
  };
}

export async function listDefCalls(context: ActionContext, status: DefCallStatus) {
  const rows = getDefCalls(context.scope)
    .filter((call) => defCallStatus(call) === status)
    .map((call) => defCallRow(context.guildId, call));
  return withVillages(context.config.serverKey, rows);
}

export async function getDefCall(context: ActionContext, id: number) {
  const call = getDefCalls(context.scope).find((r) => r.id === id);
  if (!call) return null;
  const [row] = await withVillages(context.config.serverKey, [defCallRow(context.guildId, call)]);
  return row;
}

// --- Pushes ---

export type PushStatus = "open" | "closed";
export const PUSH_STATUSES = ["open", "closed"] as const;

function pushRow(guildId: string, push: PushRequest) {
  return {
    id: push.id,
    x: push.x,
    y: push.y,
    status: (push.closed ? "closed" : "open") as PushStatus,
    completed: push.completed,
    resourcesSent: push.resourcesSent,
    resourcesNeeded: push.resourcesNeeded,
    requesterId: push.requesterId,
    requesterAccount: push.requesterAccount,
    createdAt: push.createdAt,
    /** Every contributor, largest first (the card shows only the top few). */
    contributors: [...push.contributors].sort((a, b) => b.resources - a.resources),
    threadUrl: threadUrl(guildId, push.channelId),
  };
}

export async function listPushes(context: ActionContext, status: PushStatus) {
  const rows = getAllPushRequests(context.scope)
    .filter((push) => (push.closed ? "closed" : "open") === status)
    .map((push) => pushRow(context.guildId, push));
  return withVillages(context.config.serverKey, rows);
}

export async function getPush(context: ActionContext, id: number) {
  const push = getAllPushRequests(context.scope).find((r) => r.id === id);
  if (!push) return null;
  const [row] = await withVillages(context.config.serverKey, [pushRow(context.guildId, push)]);
  return row;
}

// --- Scouts ---

export type ScoutStatus = ScoutRequest["status"];
export const SCOUT_STATUSES = ["open", "done"] as const;

function scoutRow(scout: ScoutRequest) {
  return { ...scout, label: `#${formatScoutId(scout.id)}` };
}

/** Scout requests in the scope with that status, newest first. */
export async function listScouts(context: ActionContext, status: ScoutStatus) {
  const rows = getAllScoutRequests(context.scope)
    .filter((scout) => scout.status === status)
    .map(scoutRow)
    .reverse();
  return withVillages(context.config.serverKey, rows, SendType.attack);
}

// --- Undo and history ---

function historyRow(context: ActionContext, action: Action) {
  return {
    id: action.id,
    type: action.type,
    userId: action.userId,
    timestamp: action.timestamp,
    requestId: action.requestId,
    x: action.coords.x,
    y: action.coords.y,
    description: getActionDescription(action),
    undone: action.undone,
    expired: !!action.expiredReason,
    /** Same answer `/undo` gives: not undone yet, and the actor's own action or `manage`. */
    canUndo: !action.undone && !action.expiredReason && checkUndoPermission(context, action.userId) === null,
  };
}

export const HISTORY_LIMIT = 50;

/** Newest first, at most `limit` (the store keeps the last 50). */
export function getHistory(context: ActionContext, limit = HISTORY_LIMIT) {
  return getRecentActions(context.scope, limit).map((action) => historyRow(context, action));
}

// --- Overview ---

const ACTIVITY_ROWS = 20;
/** Rows per list on the Server home; `counts` gives the full totals. */
export const OVERVIEW_ROWS = 5;

/**
 * The Server home: open counts, the top open items of each kind (def calls by
 * landing time, the stack in queue order, pushes and scouts oldest first), the
 * actor's own open requests, their linked account, and the latest activity.
 */
export async function getOverview(context: ActionContext) {
  const { scope, userId, guildId, config } = context;
  const stack = getGuildDefenseData(scope).requests;
  const defCalls = getDefCalls(scope)
    .filter((c) => defCallStatus(c) === "open")
    .sort((a, b) => a.landingAt - b.landingAt);
  const pushes = getAllPushRequests(scope).filter((p) => !p.closed);
  const scouts = getAllScoutRequests(scope).filter((s) => s.status === "open");
  const account = getAccountForUser(guildId, userId);
  const key = config.serverKey;
  const top = <T extends { x: number; y: number }>(rows: T[], sendType?: SendType) => withVillages(key, rows.slice(0, OVERVIEW_ROWS), sendType);
  return {
    counts: { stack: stack.length, defCalls: defCalls.length, pushes: pushes.length, scouts: scouts.length },
    stack: await top(
      stack.map((r) => ({ id: r.id, x: r.x, y: r.y, needed: r.troopsNeeded, sent: r.troopsSent, requesterId: r.requesterId }))
    ),
    defCalls: await top(
      defCalls.map((c) => ({ id: c.id, x: c.x, y: c.y, landingAt: c.landingAt, needed: c.troopsNeeded ?? null, sent: c.troopsSent }))
    ),
    pushes: await top(pushes.map((p) => ({ id: p.id, x: p.x, y: p.y, needed: p.resourcesNeeded, sent: p.resourcesSent }))),
    scouts: await top(scouts.map((s) => ({ id: s.id, x: s.x, y: s.y, note: s.note || null, going: s.going.length })), SendType.attack),
    mine: {
      stack: stack.filter((r) => r.requesterId === userId).map((r) => r.id),
      defCalls: defCalls.filter((r) => r.requesterId === userId).map((r) => r.id),
      pushes: pushes.filter((r) => r.requesterId === userId).map((r) => r.id),
      scouts: scouts.filter((r) => r.requesterId === userId).map((r) => r.id),
    },
    /** The viewer's linked account and its sitters (with their own linked account, if any), or null when not linked. */
    myAccount: account
      ? {
          name: account,
          sitters: (getGuildPlayerData(guildId).sitters[account] ?? []).map((id) => ({ userId: id, account: getAccountForUser(guildId, id) })),
        }
      : null,
    timezone: config.serverTimezone ?? null,
    activity: getHistory(context, ACTIVITY_ROWS),
  };
}
