import { addReminder, deleteReminder, getNextFireTime, getRemindersForGuild, parseTime } from "../services/reminder-scheduler";
import { errors, success } from "./messages";
import { checkCommandDefault, checkConfigAdmin } from "./permissions";
import { ActionContext, PlainActionResult } from "./types";

export interface ReminderAddInput {
  /** Channel the reminder posts to. */
  channelId: string;
  text: string;
  intervalMinutes: number;
  /** `HH:MM`, 24h, UTC. */
  fromTime: string;
  toTime: string;
}

function checkReminderAdmin(context: ActionContext): string | null {
  return checkConfigAdmin(context) ?? checkCommandDefault(context, "reminder");
}

/** Add a repeating reminder (`/reminder add`). Config admins only; not undoable. */
export function executeReminderAddAction(
  context: ActionContext,
  input: ReminderAddInput
): PlainActionResult<{ reminderId: number }> {
  const denied = checkReminderAdmin(context);
  if (denied) return { success: false, error: denied };
  if (parseTime(input.fromTime) === null) return { success: false, error: errors.reminderBadStart(input.fromTime) };
  if (parseTime(input.toTime) === null) return { success: false, error: errors.reminderBadEnd(input.toTime) };

  try {
    const reminder = addReminder(context.client, {
      guildId: context.guildId,
      channelId: input.channelId,
      creatorId: context.userId,
      text: input.text,
      intervalMinutes: input.intervalMinutes,
      fromTime: input.fromTime,
      toTime: input.toTime,
    });
    const nextFire = Math.floor(getNextFireTime(reminder) / 1000);
    return {
      success: true,
      reminderId: reminder.id,
      confirmText: success.reminderCreated(
        reminder.id,
        formatInterval(input.intervalMinutes),
        input.fromTime,
        input.toTime,
        nextFire
      ),
    };
  } catch (error) {
    console.error("[Reminder] Failed to add reminder:", error);
    return { success: false, error: errors.reminderCreateFailed() };
  }
}

/** Delete one of this server's reminders (`/reminder delete`). Config admins only; not undoable. */
export function executeReminderDeleteAction(context: ActionContext, input: { id: number }): PlainActionResult {
  const denied = checkReminderAdmin(context);
  if (denied) return { success: false, error: denied };
  if (!getRemindersForGuild(context.guildId).some((r) => r.id === input.id)) {
    return { success: false, error: errors.reminderNotFound(input.id) };
  }
  if (!deleteReminder(input.id)) return { success: false, error: errors.reminderDeleteFailed(input.id) };
  return { success: true, confirmText: success.reminderDeleted(input.id) };
}

/** `45m`, `4h`, `1h 30m`. */
export function formatInterval(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`;
}
