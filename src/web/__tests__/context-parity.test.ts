import { mkdtempSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { BaseInteraction, PermissionFlagsBits, PermissionsBitField } from "discord.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildActionContext } from "../../actions/context";
import { checkCommandDefault, checkConfigAdmin, checkPermission, checkUndoPermission } from "../../actions/permissions";
import { ActionContext } from "../../actions/types";
import { getScopeConfig, setPermissionRoles } from "../../config/guild-config";
import { isBotOwner } from "../../config/owners";
import { closeDb } from "../../db";
import { buildWebActionContext } from "../context";
import { createDevClient, createDevDirectory, DEV, seedDevData } from "../dev-fixtures";

/**
 * Design "Test plan" item 5: the same member gets the same answers from a
 * context built from an interaction and one built by the web.
 */

const originalCwd = process.cwd();
const client = createDevClient();
const directory = createDevDirectory();
const OTHER_USER = "499999999999999999";

beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "drama-parity-"));
  mkdirSync(join(dir, "data"));
  process.chdir(dir);
  seedDevData();
});

afterAll(() => {
  closeDb();
  process.chdir(originalCwd);
});

interface Case {
  name: string;
  userId: string;
  roles: string[];
  permissions: bigint;
}

const CASES: Case[] = [
  { name: "plain member", userId: DEV.users.requester, roles: [], permissions: 0n },
  { name: "request role", userId: DEV.users.requester, roles: [DEV.roles.request], permissions: 0n },
  { name: "manage role", userId: DEV.users.manager, roles: [DEV.roles.request, DEV.roles.manage], permissions: 0n },
  { name: "Administrator", userId: DEV.users.admin, roles: [], permissions: PermissionFlagsBits.Administrator },
  { name: "Manage Channels only", userId: DEV.users.manageChannels, roles: [], permissions: PermissionFlagsBits.ManageChannels },
  { name: "Manage Guild only", userId: DEV.users.manageGuild, roles: [], permissions: PermissionFlagsBits.ManageGuild },
  // Discord reports every permission for the guild owner.
  { name: "guild owner", userId: DEV.users.owner, roles: [], permissions: PermissionsBitField.All },
  { name: "bot owner", userId: DEV.users.botOwner, roles: [], permissions: 0n },
];

/** An interaction as Discord sends it: API member roles without @everyone, permission bits as a bitfield. */
function fakeInteraction(c: Case): BaseInteraction {
  return {
    client,
    user: { id: c.userId },
    member: { roles: c.roles },
    memberPermissions: new PermissionsBitField(c.permissions),
  } as unknown as BaseInteraction;
}

/**
 * Answers from the shared helpers. `checkCommandDefault` only checks web calls
 * (Discord already applied the default), so it is asked as if from the web.
 */
function answers(context: ActionContext) {
  return {
    request: checkPermission(context, "request"),
    manage: checkPermission(context, "manage"),
    manageOthersRequest: checkPermission(context, "manage", OTHER_USER),
    manageOwnRequest: checkPermission(context, "manage", context.userId),
    undoOthers: checkUndoPermission(context, OTHER_USER),
    undoOwn: checkUndoPermission(context, context.userId),
    configAdmin: checkConfigAdmin(context),
    setupDefault: checkCommandDefault({ ...context, surface: "web" }, "setup"),
    isAdministrator: context.isAdministrator,
  };
}

/** What the Discord surface decides, through discord.js's own permission checks. */
function discordJsAnswers(context: ActionContext, interaction: BaseInteraction) {
  const bits = interaction.memberPermissions!;
  return {
    request: checkPermission(context, "request"),
    manage: checkPermission(context, "manage"),
    manageOthersRequest: checkPermission(context, "manage", OTHER_USER),
    manageOwnRequest: checkPermission(context, "manage", context.userId),
    undoOthers: checkUndoPermission(context, OTHER_USER),
    undoOwn: checkUndoPermission(context, context.userId),
    // `isAdmin()`: Administrator, Manage Channels, or a bot owner.
    configAdmin:
      isBotOwner(context.userId) || bits.has(PermissionFlagsBits.Administrator) || bits.has(PermissionFlagsBits.ManageChannels),
    // `/setup` default member permission: Manage Guild (Administrator implies it).
    // `checkCommandDefault()` also lets a bot owner through on the web.
    setupDefault: isBotOwner(context.userId) || bits.has(PermissionFlagsBits.ManageGuild),
    isAdministrator: context.isAdministrator,
  };
}

describe.each([
  { lists: "with request and manage roles", request: [DEV.roles.request], manage: [DEV.roles.manage] },
  { lists: "with empty role lists", request: [] as string[], manage: [] as string[] },
])("context parity $lists", ({ request, manage }) => {
  it.each(CASES)("$name", async (c) => {
    setPermissionRoles(DEV.guild, "request", request);
    setPermissionRoles(DEV.guild, "manage", manage);
    directory.add(DEV.guild, { userId: c.userId, roleIds: c.roles, permissions: c.permissions });
    const scope = { guildId: DEV.guild };

    const interaction = fakeInteraction(c);
    const fromDiscord = buildActionContext(interaction, scope, getScopeConfig(scope));
    const fromWeb = await buildWebActionContext({ client, directory }, c.userId, DEV.guild, "main");
    expect(fromWeb).not.toBeNull();

    expect(fromWeb!.roleIds.slice().sort()).toEqual(fromDiscord.roleIds.slice().sort());
    expect(fromWeb!.memberPermissions).toBe(interaction.memberPermissions!.bitfield);
    expect(fromWeb!.surface).toBe("web");
    expect(answers(fromWeb!)).toEqual(answers(fromDiscord));

    // The shared helpers agree with discord.js's own checks.
    const helpers = answers(fromWeb!);
    expect({
      ...helpers,
      configAdmin: helpers.configAdmin === null,
      setupDefault: helpers.setupDefault === null,
    }).toEqual(discordJsAnswers(fromDiscord, interaction));
  });
});
