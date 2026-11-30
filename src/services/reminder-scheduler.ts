import { Client, TextChannel } from "discord.js";
import { db, docStore, transaction } from "../db";
import { scheduleAt } from "../utils/time";

export interface Reminder {
  id: number;
  guildId: string;
  channelId: string;
  creatorId: string;
  text: string;
  intervalMinutes: number;
  fromTime: string; // "HH:MM" format
  toTime: string; // "HH:MM" format
  createdAt: number;
  lastFiredAt?: number;
}

/** One row per reminder in `reminders`; `meta.reminders_next_id` holds the next ID. Was `data/reminders.json`. */
const store = docStore<Reminder>("reminders", "id", {
  columns: (reminder) => ({ guild_id: reminder.guildId }),
});

const NEXT_ID_META_KEY = "reminders_next_id";

// In-memory map of active timeouts by reminder ID
const activeTimeouts = new Map<number, () => void>();

function readNextId(): number {
  const row = db().prepare("SELECT value FROM meta WHERE key = ?").get(NEXT_ID_META_KEY) as
    | { value: string }
    | undefined;
  if (row) return Number(row.value);
  const maxRow = db().prepare("SELECT MAX(CAST(id AS INTEGER)) AS max_id FROM reminders").get() as
    | { max_id: number | null }
    | undefined;
  return (maxRow?.max_id ?? 0) + 1;
}

function writeNextId(nextId: number): void {
  db()
    .prepare(
      "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    )
    .run(NEXT_ID_META_KEY, String(nextId));
}

/**
 * Parse "HH:MM" time string to minutes since midnight.
 * Returns null if invalid format.
 */
export function parseTime(timeStr: string): number | null {
  const match = timeStr.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/**
 * Check if a time (in minutes since midnight) is within the from-to window.
 * Handles overnight windows (e.g., from 22:00 to 06:00).
 */
function isWithinWindow(
  timeMinutes: number,
  fromMinutes: number,
  toMinutes: number
): boolean {
  if (toMinutes > fromMinutes) {
    // Normal window (e.g., 10:00-23:00)
    return timeMinutes >= fromMinutes && timeMinutes <= toMinutes;
  } else {
    // Overnight window (e.g., 22:00-06:00)
    return timeMinutes >= fromMinutes || timeMinutes <= toMinutes;
  }
}

/**
 * Calculate the next fire timestamp for a reminder.
 * Returns Unix timestamp in milliseconds.
 */
function calculateNextFireTime(reminder: Reminder): number {
  const fromMinutes = parseTime(reminder.fromTime)!;
  const toMinutes = parseTime(reminder.toTime)!;
  const interval = reminder.intervalMinutes;

  const now = new Date();
  const currentMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();

  // Helper to build timestamp from minutes and days offset
  const buildTimestamp = (minutes: number, daysOffset: number): number => {
    const date = new Date(now);
    date.setUTCDate(date.getUTCDate() + daysOffset);
    date.setUTCHours(Math.floor(minutes / 60));
    date.setUTCMinutes(minutes % 60);
    date.setUTCSeconds(0);
    date.setUTCMilliseconds(0);
    return date.getTime();
  };

  let nextMinutes: number;
  let daysToAdd = 0;

  if (reminder.lastFiredAt) {
    // Calculate based on last fire time + interval
    const lastFire = new Date(reminder.lastFiredAt);
    const lastFireMinutes =
      lastFire.getUTCHours() * 60 + lastFire.getUTCMinutes();
    nextMinutes = lastFireMinutes + interval;

    // Normalize to 0-1440 range
    while (nextMinutes >= 1440) {
      nextMinutes -= 1440;
      daysToAdd++;
    }
  } else {
    // First fire: find the next slot at or after current time within the window
    // Calculate how many intervals have passed since window start today
    if (isWithinWindow(currentMinutes, fromMinutes, toMinutes)) {
      // We're currently in the window - find next slot
      const minutesSinceWindowStart =
        currentMinutes >= fromMinutes
          ? currentMinutes - fromMinutes
          : currentMinutes + 1440 - fromMinutes; // overnight window
      const intervalsPassed = Math.floor(minutesSinceWindowStart / interval);
      nextMinutes = fromMinutes + (intervalsPassed + 1) * interval;

      // Normalize
      while (nextMinutes >= 1440) {
        nextMinutes -= 1440;
        daysToAdd++;
      }
    } else {
      // We're outside the window - schedule for next window start
      nextMinutes = fromMinutes;
      if (toMinutes > fromMinutes) {
        // Normal window: if we're past toTime, schedule for tomorrow
        if (currentMinutes > toMinutes) {
          daysToAdd = 1;
        }
      }
      // For overnight windows when outside, fromMinutes is always in the future today
    }
  }

  // Check if next time is within window
  if (!isWithinWindow(nextMinutes, fromMinutes, toMinutes)) {
    // Move to start of next window
    nextMinutes = fromMinutes;
    daysToAdd++;
  }

  // Build the target timestamp
  let targetTime = buildTimestamp(nextMinutes, daysToAdd);

  // Safety check: if still in the past, advance to next occurrence
  while (targetTime <= now.getTime()) {
    nextMinutes += interval;
    if (nextMinutes >= 1440) {
      nextMinutes -= 1440;
      daysToAdd++;
    }
    if (!isWithinWindow(nextMinutes, fromMinutes, toMinutes)) {
      nextMinutes = fromMinutes;
      daysToAdd++;
    }
    targetTime = buildTimestamp(nextMinutes, daysToAdd);
  }

  return targetTime;
}

/**
 * Schedule the next firing of a reminder.
 */
function scheduleNextFire(client: Client, reminder: Reminder): void {
  // Clear any existing timeout
  const existingTimeout = activeTimeouts.get(reminder.id);
  if (existingTimeout) {
    existingTimeout();
  }

  const nextFireTime = calculateNextFireTime(reminder);
  const delayMs = nextFireTime - Date.now();

  if (delayMs > 0) {
    console.log(
      `[ReminderScheduler] Reminder #${reminder.id} scheduled for ${new Date(nextFireTime).toISOString()} (in ${Math.round(delayMs / 1000 / 60)} minutes)`
    );
    const cancel = scheduleAt(nextFireTime, async () => {
      await fireReminder(client, reminder);
    });
    activeTimeouts.set(reminder.id, cancel);
  }
}

/**
 * Fire a reminder: send the message and reschedule.
 */
async function fireReminder(client: Client, reminder: Reminder): Promise<void> {
  console.log(`[ReminderScheduler] Firing reminder #${reminder.id}`);

  // Update lastFiredAt
  const updated = transaction(() => {
    const current = store.get(String(reminder.id));
    if (!current) return undefined;
    const next: Reminder = { ...current, lastFiredAt: Date.now() };
    store.put(String(reminder.id), next);
    return next;
  });

  if (!updated) {
    // Reminder was deleted
    activeTimeouts.delete(reminder.id);
    return;
  }

  try {
    const channel = (await client.channels.fetch(
      updated.channelId
    )) as TextChannel | null;
    if (!channel || !("send" in channel)) {
      console.error(
        `[ReminderScheduler] Channel ${updated.channelId} not found or not a text channel`
      );
      return;
    }

    await channel.send({ content: updated.text });
  } catch (error) {
    console.error(`[ReminderScheduler] Failed to send reminder:`, error);
  }

  // Reschedule for next occurrence
  scheduleNextFire(client, updated);
}

/**
 * Add a new reminder and schedule it.
 */
export function addReminder(
  client: Client,
  reminder: Omit<Reminder, "id" | "createdAt">
): Reminder {
  const newReminder = transaction(() => {
    const id = readNextId();
    const created: Reminder = {
      ...reminder,
      id,
      createdAt: Date.now(),
    };
    store.put(String(id), created);
    writeNextId(id + 1);
    return created;
  });

  scheduleNextFire(client, newReminder);

  return newReminder;
}

/**
 * Delete a reminder by ID.
 * Returns true if found and deleted, false otherwise.
 */
export function deleteReminder(id: number): boolean {
  const deleted = transaction(() => {
    if (!store.get(String(id))) {
      return false;
    }
    store.delete(String(id));
    return true;
  });

  if (!deleted) {
    return false;
  }

  // Cancel any pending timeout
  const timeout = activeTimeouts.get(id);
  if (timeout) {
    timeout();
    activeTimeouts.delete(id);
  }

  return true;
}

/**
 * Get all reminders for a guild.
 */
export function getRemindersForGuild(guildId: string): Reminder[] {
  const rows = db()
    .prepare("SELECT data FROM reminders WHERE guild_id = ? ORDER BY rowid")
    .all(guildId) as { data: string }[];
  return rows.map((row) => JSON.parse(row.data) as Reminder);
}

/**
 * Get next fire time for a reminder (for display purposes).
 */
export function getNextFireTime(reminder: Reminder): number {
  return calculateNextFireTime(reminder);
}

/**
 * Load all reminders and reschedule them.
 * Call this on bot startup.
 */
export function loadAndRescheduleReminders(client: Client): void {
  const reminders = Array.from(store.getAll().values());

  for (const reminder of reminders) {
    scheduleNextFire(client, reminder);
  }

  console.log(
    `[ReminderScheduler] Loaded and scheduled ${reminders.length} reminders`
  );
}

/** Cancel all in-memory reminder timers without removing persisted reminders. */
export function stopReminderScheduler(): void {
  for (const cancel of activeTimeouts.values()) cancel();
  activeTimeouts.clear();
}
