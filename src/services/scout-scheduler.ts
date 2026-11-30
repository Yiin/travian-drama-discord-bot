import { Client, TextChannel } from "discord.js";
import { db, docStore, transaction } from "../db";
import { scheduleAt } from "../utils/time";
import { getVillageAt, formatVillageDisplay } from "./map-data";
import { getGuildConfig } from "../config/guild-config";

export interface ScoutNotification {
  messageId: string;
  channelId: string;
  guildId: string;
  requesterId: string;
  goingUserId: string;
  goingUserName: string;
  coords: { x: number; y: number };
  arrivalTimestamp: number; // Unix timestamp in seconds
}

/** One row per `(messageId, goingUserId)` in `scout_notifications`. Was `data/scout-notifications.json`. */
const store = docStore<ScoutNotification>("scout_notifications", "id", {
  columns: (n) => ({ message_id: n.messageId, going_user_id: n.goingUserId }),
});

function notificationKey(messageId: string, goingUserId: string): string {
  return `${messageId}:${goingUserId}`;
}

// In-memory map of active timeouts by `<messageId>:<goingUserId>`
const activeTimeouts = new Map<string, () => void>();

/**
 * Schedule a scout notification. Persists to disk and sets up in-memory timeout.
 */
export function scheduleScoutNotification(
  client: Client,
  notification: ScoutNotification,
  markAsDone: (messageId: string, channelId: string, client: Client) => Promise<void>
): void {
  console.log(`[ScoutScheduler] Scheduling notification for message ${notification.messageId}, arrival: ${new Date(notification.arrivalTimestamp * 1000).toISOString()}`);

  // Save to persistent storage (replaces any existing notification for this message+user)
  const timeoutKey = notificationKey(notification.messageId, notification.goingUserId);
  store.put(timeoutKey, notification);

  // Clear any existing timeout for this user+message combo
  const existingTimeout = activeTimeouts.get(timeoutKey);
  if (existingTimeout) {
    existingTimeout();
  }

  // Schedule the notification
  const now = Math.floor(Date.now() / 1000);
  const delayMs = (notification.arrivalTimestamp - now) * 1000;

  if (delayMs > 0) {
    console.log(`[ScoutScheduler] Setting timeout for ${delayMs}ms (${Math.round(delayMs / 1000 / 60)} minutes)`);
    const cancel = scheduleAt(notification.arrivalTimestamp * 1000, async () => {
      console.log(`[ScoutScheduler] Timeout fired for message ${notification.messageId}`);
      await fireNotification(client, notification, markAsDone);
    });
    activeTimeouts.set(timeoutKey, cancel);
  } else {
    console.log(`[ScoutScheduler] Delay is ${delayMs}ms, not scheduling (time already passed)`);
  }
}

/**
 * Cancel all pending notifications for a scout message (when manually marked done).
 */
export function cancelScoutNotifications(messageId: string): void {
  // Remove from persistent storage
  transaction(() => {
    const rows = db()
      .prepare("SELECT id FROM scout_notifications WHERE message_id = ?")
      .all(messageId) as { id: string }[];
    for (const row of rows) {
      store.delete(row.id);
    }
  });

  // Clear in-memory timeouts for this message
  for (const [key, timeout] of activeTimeouts.entries()) {
    if (key.startsWith(`${messageId}:`)) {
      timeout();
      activeTimeouts.delete(key);
    }
  }
}

/**
 * Fire a notification and mark the scout request as done.
 */
async function fireNotification(
  client: Client,
  notification: ScoutNotification,
  markAsDone: (messageId: string, channelId: string, client: Client) => Promise<void>
): Promise<void> {
  console.log(`[ScoutScheduler] Firing notification for message ${notification.messageId}`);
  const { messageId, channelId, guildId, requesterId, goingUserId, coords } = notification;

  // Remove from persistent storage
  const timeoutKey = notificationKey(messageId, goingUserId);
  store.delete(timeoutKey);

  // Clear from active timeouts
  activeTimeouts.delete(timeoutKey);

  try {
    const channel = await client.channels.fetch(channelId) as TextChannel | null;
    if (!channel || !("send" in channel)) {
      return;
    }

    const config = getGuildConfig(guildId);
    const serverKey = config?.serverKey;

    let targetDisplay = `(${coords.x}|${coords.y})`;
    if (serverKey) {
      const village = await getVillageAt(serverKey, coords.x, coords.y);
      if (village) {
        targetDisplay = formatVillageDisplay(serverKey, village);
      }
    }

    // Send notification (don't tag going user to avoid unnecessary pings)
    const goingName = notification.goingUserName || `<@${goingUserId}>`;
    await channel.send({
      content: `<@${requesterId}> scouts from ${goingName} to ${targetDisplay} should have arrived!`,
    });

    // Mark as done
    await markAsDone(messageId, channelId, client);
  } catch (error) {
    console.error("Failed to send scout notification:", error);
  }
}

/**
 * Load all pending notifications from disk and reschedule them.
 * Call this on bot startup.
 */
export function loadAndRescheduleNotifications(
  client: Client,
  markAsDone: (messageId: string, channelId: string, client: Client) => Promise<void>
): void {
  const notifications = Array.from(store.getAll().values());
  const now = Math.floor(Date.now() / 1000);
  let validCount = 0;

  for (const notification of notifications) {
    if (notification.arrivalTimestamp <= now) {
      // Already expired - fire immediately (deletes from store synchronously)
      fireNotification(client, notification, markAsDone);
    } else {
      validCount++;
      const timeoutKey = notificationKey(notification.messageId, notification.goingUserId);
      const existingTimeout = activeTimeouts.get(timeoutKey);
      if (existingTimeout) {
        existingTimeout();
      }
      const cancel = scheduleAt(notification.arrivalTimestamp * 1000, async () => {
        await fireNotification(client, notification, markAsDone);
      });
      activeTimeouts.set(timeoutKey, cancel);
    }
  }

  console.log(`Loaded ${validCount} pending scout notifications`);
}

/** Cancel all in-memory scout timers without removing persisted notifications. */
export function stopScoutScheduler(): void {
  for (const cancel of activeTimeouts.values()) cancel();
  activeTimeouts.clear();
}
