import { beforeEach, describe, expect, it, vi } from "vitest";
import { PermissionFlagsBits } from "discord.js";
import { configAdmins, makeContext, notConfigAdmins } from "./gate-helpers";

vi.mock("../../services/reminder-scheduler", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../services/reminder-scheduler")>();
  return {
    parseTime: real.parseTime,
    addReminder: vi.fn((_client, r) => ({ ...r, id: 4, createdAt: 0 })),
    deleteReminder: vi.fn().mockReturnValue(true),
    getRemindersForGuild: vi.fn().mockReturnValue([{ id: 4, guildId: "g1" }]),
    getNextFireTime: vi.fn().mockReturnValue(1_700_000_000_000),
  };
});

import { addReminder, deleteReminder } from "../../services/reminder-scheduler";
import { executeReminderAddAction, executeReminderDeleteAction, formatInterval } from "../reminder.action";

beforeEach(() => vi.clearAllMocks());

const input = { channelId: "c1", text: "Hi", intervalMinutes: 90, fromTime: "10:00", toTime: "23:00" };
const DENIED = { success: false, error: "⚠️ **Only administrators can do this.**" };

describe("executeReminderAddAction", () => {
  it("adds the reminder and says when it fires next", () => {
    const result = executeReminderAddAction(makeContext(configAdmins["Manage Channels"]), input);
    expect(result).toEqual({
      success: true,
      reminderId: 4,
      confirmText:
        "Reminder **#4** created!\nWill post every **1h 30m** between **10:00** and **23:00** UTC.\n" +
        "Next: <t:1700000000:R> (<t:1700000000:f>)",
    });
    expect(addReminder).toHaveBeenCalledWith({}, expect.objectContaining({ guildId: "g1", channelId: "c1", creatorId: "u1" }));
  });

  it("refuses a bad start time", () => {
    const result = executeReminderAddAction(makeContext(configAdmins.Administrator), { ...input, fromTime: "25:00" });
    expect(result.success).toBe(false);
    expect(addReminder).not.toHaveBeenCalled();
  });

  for (const [name, overrides] of Object.entries(configAdmins)) {
    it(`allows ${name}`, () => expect(executeReminderAddAction(makeContext(overrides), input).success).toBe(true));
  }
  for (const [name, overrides] of Object.entries(notConfigAdmins)) {
    it(`refuses ${name}`, () => {
      expect(executeReminderAddAction(makeContext(overrides), input)).toEqual(DENIED);
      expect(addReminder).not.toHaveBeenCalled();
    });
  }

  it("needs Manage Guild on the web as well", () => {
    const web = { surface: "web" as const };
    expect(executeReminderAddAction(makeContext({ ...web, memberPermissions: PermissionFlagsBits.ManageChannels }), input)).toEqual(DENIED);
    const both = PermissionFlagsBits.ManageChannels | PermissionFlagsBits.ManageGuild;
    expect(executeReminderAddAction(makeContext({ ...web, memberPermissions: both }), input).success).toBe(true);
  });
});

describe("executeReminderDeleteAction", () => {
  it("deletes a reminder of this server", () => {
    expect(executeReminderDeleteAction(makeContext(configAdmins.Administrator), { id: 4 })).toEqual({
      success: true,
      confirmText: "Reminder **#4** deleted.",
    });
  });

  it("refuses a reminder of another server", () => {
    expect(executeReminderDeleteAction(makeContext(configAdmins.Administrator), { id: 9 })).toEqual({
      success: false,
      error: "Reminder **#9** not found in this server.",
    });
    expect(deleteReminder).not.toHaveBeenCalled();
  });

  for (const [name, overrides] of Object.entries(notConfigAdmins)) {
    it(`refuses ${name}`, () => {
      expect(executeReminderDeleteAction(makeContext(overrides), { id: 4 })).toEqual(DENIED);
      expect(deleteReminder).not.toHaveBeenCalled();
    });
  }
});

it("formatInterval", () => {
  expect([formatInterval(45), formatInterval(240), formatInterval(90)]).toEqual(["45m", "4h", "1h 30m"]);
});
