import { Client } from "discord.js";
import { GuildConfig } from "../config/guild-config";
import { Scope } from "../config/scope";
import { DefenseRequest } from "../services/defense-requests";

/**
 * Context passed to every action - contains validated guild info
 */
export interface ActionContext {
  guildId: string;
  /** The confed the action runs in. Requests, history and stats are stored per scope. */
  scope: Scope;
  /** Config as seen from `scope` (see `getScopeConfig`). */
  config: GuildConfig;
  client: Client;
  userId: string; // The user performing the action
  /** Role IDs of the acting member, including the @everyone role (the guild ID). */
  roleIds: string[];
  /** Administrator permission or a bot owner: passes every permission check. */
  isAdministrator: boolean;
  /** Discord permission bits of the acting member (`PermissionFlagsBits`), `0n` when unknown. */
  memberPermissions: bigint;
  /**
   * Where the call came from. Discord applies a slash command's default member
   * permission (and the server's overrides) before the bot sees it, so
   * `checkCommandDefault()` only runs for `web`.
   */
  surface: "discord" | "web";
}

/**
 * Result from config validation - either valid context or error
 */
export type ConfigValidation =
  | { valid: true; guildId: string; scope: Scope; config: GuildConfig }
  | { valid: false; error: string };

/**
 * Base result type for successful actions
 */
export interface ActionSuccess {
  success: true;
  actionId: number; // For undo reference
  actionText: string; // Public audit line, e.g. "<@user> sent **200** to Village"
  confirmText?: string; // Ephemeral confirmation for the actor, "✅ What changed. New state."
}

/**
 * Failed action result with error message
 */
export interface ActionError {
  success: false;
  error: string;
}

/**
 * Result of an action that records no undo entry (config, accounts, panels).
 * `confirmText` is the ephemeral reply for the actor.
 */
export type PlainActionResult<T extends object = object> = ({ success: true; confirmText: string } & T) | ActionError;

// --- Sent Action Types ---

export interface SentActionInput {
  target: string; // Request ID or coordinates string
  troops: number;
  creditUserId: string; // User to credit (may differ from action performer)
}

export interface SentActionSuccess extends ActionSuccess {
  villageName: string;
  troopsSent: number;
  troopsNeeded: number;
  isComplete: boolean;
  coords: { x: number; y: number };
}

export type SentActionResult = SentActionSuccess | ActionError;

// --- Def Action Types ---

export interface DefActionInput {
  coords: string; // Coordinates string (will be parsed)
  troopsNeeded: number;
  message: string;
}

export interface DefActionSuccess extends ActionSuccess {
  requestId: number;
  villageName: string;
  playerName: string;
  allianceName?: string;
  coords: { x: number; y: number };
}

export type DefActionResult = DefActionSuccess | ActionError;

// --- DeleteDef Action Types ---

export interface DeleteDefActionInput {
  requestId: number;
}

export interface DeleteDefActionSuccess extends ActionSuccess {
  requestId: number;
  villageName: string;
  playerName: string;
  coords: { x: number; y: number };
}

export type DeleteDefActionResult = DeleteDefActionSuccess | ActionError;

// --- UpdateDef Action Types ---

export interface UpdateDefActionInput {
  requestId: number;
  troopsSent?: number;
  troopsNeeded?: number;
  message?: string;
}

export interface UpdateDefActionSuccess extends ActionSuccess {
  requestId: number;
  updatedFields: string[];
  wasCompleted: boolean;
  request: DefenseRequest;
}

export type UpdateDefActionResult = UpdateDefActionSuccess | ActionError;

// --- Undo Action Types ---

export interface UndoActionInput {
  actionId: number;
}

export interface UndoActionSuccess extends ActionSuccess {
  description: string; // What was undone
}

export type UndoActionResult = UndoActionSuccess | ActionError;

// --- Scout Action Types ---

export interface ScoutActionInput {
  coords: string; // Coordinates string (will be parsed)
  message: string;
  requesterId: string; // User ID of who requested the scout
  scoutRoleId?: string; // Optional role to ping
}

export interface ScoutActionSuccess {
  success: true;
  villageName: string;
  playerName: string;
  population: number;
  rallyLink?: string; // undefined for unknown/new villages
  villageDisplay: string;
  coords: { x: number; y: number };
}

export type ScoutActionResult = ScoutActionSuccess | ActionError;

// --- Push Request Action Types ---

export interface PushRequestActionInput {
  coords: string;
  resourcesNeeded: number;
}

export interface PushRequestActionSuccess extends ActionSuccess {
  requestId: number;
  villageName: string;
  playerName: string;
  allianceName?: string;
  requesterAccount: string;
  coords: { x: number; y: number };
  channelId?: string;
}

export type PushRequestActionResult = PushRequestActionSuccess | ActionError;

// --- Push Sent Action Types ---

export interface PushSentActionInput {
  target: string; // Request ID or coordinates string
  resources: number;
  creditUserId?: string; // User to credit (defaults to the actor)
}

export interface PushSentActionSuccess extends ActionSuccess {
  villageName: string;
  resourcesSent: number;
  resourcesNeeded: number;
  isComplete: boolean;
  coords: { x: number; y: number };
}

export type PushSentActionResult = PushSentActionSuccess | ActionError;

// --- Push Delete Action Types ---

export interface PushDeleteActionInput {
  requestId: number;
}

export interface PushDeleteActionSuccess extends ActionSuccess {
  requestId: number;
  villageName: string;
  playerName: string;
  coords: { x: number; y: number };
}

export type PushDeleteActionResult = PushDeleteActionSuccess | ActionError;

// --- Push Close Action Types ---

export interface PushCloseActionInput {
  requestId: number;
}

export interface PushCloseActionSuccess extends ActionSuccess {
  requestId: number;
  coords: { x: number; y: number };
}

export type PushCloseActionResult = PushCloseActionSuccess | ActionError;

// --- Push Edit Action Types ---

export interface PushEditActionInput {
  requestId: number;
  resourcesNeeded: number;
}

export interface PushEditActionSuccess extends ActionSuccess {
  requestId: number;
  oldAmount: number;
  newAmount: number;
  coords: { x: number; y: number };
}

export type PushEditActionResult = PushEditActionSuccess | ActionError;

// --- Move Action Types ---

export interface MoveActionInput {
  requestId: number;
  toPosition: number;
}

export interface MoveActionSuccess extends ActionSuccess {
  requestId: number;
  toPosition: number;
}

export type MoveActionResult = MoveActionSuccess | ActionError;

// --- Push Edit Contribution Action Types ---

export interface PushEditContributionActionInput {
  requestId: number;
  accountName: string;
  newAmount: number;
}

export interface PushEditContributionActionSuccess extends ActionSuccess {
  requestId: number;
  accountName: string;
  oldAmount: number;
  newAmount: number;
  coords: { x: number; y: number };
}

export type PushEditContributionActionResult = PushEditContributionActionSuccess | ActionError;

// --- Def Call Action Types ---

export interface DefCallRequestActionInput {
  coords: string;
  landing: string;
  comment?: string;
  troopsNeeded?: number;
}

export interface DefCallRequestActionSuccess extends ActionSuccess {
  requestId: number;
  villageName: string;
  playerName: string;
  coords: { x: number; y: number };
  channelId: string;
  landingAt: number;
}

export type DefCallRequestActionResult = DefCallRequestActionSuccess | ActionError;

export interface DefCallSentActionInput {
  requestId: number;
  troops: number;
  creditUserId?: string;
}

export interface DefCallSentActionSuccess extends ActionSuccess {
  requestId: number;
  troopsSent: number;
  totalTroops: number;
  coords: { x: number; y: number };
}

export type DefCallSentActionResult = DefCallSentActionSuccess | ActionError;

export interface DefCallEditActionInput {
  requestId: number;
  /** New total for the account. 0 removes it. */
  troops: number;
  /** Edit another member's total instead of your own. */
  creditUserId?: string;
}

export interface DefCallEditActionSuccess extends ActionSuccess {
  requestId: number;
  accountName: string;
  oldTroops: number;
  newTroops: number;
  totalTroops: number;
}

export type DefCallEditActionResult = DefCallEditActionSuccess | ActionError;

export interface DefCallCloseActionInput {
  requestId: number;
}

export interface DefCallCloseActionSuccess extends ActionSuccess {
  requestId: number;
  coords: { x: number; y: number };
}

export type DefCallCloseActionResult = DefCallCloseActionSuccess | ActionError;

// --- Push Transfer Action Types ---

export interface PushTransferActionInput {
  requestId: number;
  fromAccount: string;
  toAccount: string;
}

export interface PushTransferActionSuccess extends ActionSuccess {
  requestId: number;
  fromAccount: string;
  toAccount: string;
  transferredAmount: number;
  coords: { x: number; y: number };
}

export type PushTransferActionResult = PushTransferActionSuccess | ActionError;
