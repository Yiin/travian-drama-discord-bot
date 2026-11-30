import { ChatInputCommandInteraction, MessageFlags } from "discord.js";
import { Command } from "../types";
import { getRemindersForGuild, getNextFireTime } from "../services/reminder-scheduler";
import { requireAdmin } from "../utils/permissions";
import { errors } from "../actions/messages";
import { buildActionContext } from "../actions/context";
import { COMMAND_DEFAULT_PERMISSIONS } from "../actions/permissions";
import { runInScope } from "../actions/queue";
import { executeReminderAddAction, executeReminderDeleteAction, formatInterval } from "../actions/reminder.action";
import { getScopeConfig } from "../config/guild-config";
import { Scope } from "../config/scope";
import { guildCommand } from "./shared";

export const reminderCommand: Command = {
  topic: "admin",
  summary: "Repeating reminders posted to a channel",
  data: guildCommand("reminder", "Repeating reminders posted to this channel (admin)")
    .setDefaultMemberPermissions(COMMAND_DEFAULT_PERMISSIONS.reminder)
    .addSubcommand((subcommand) =>
      subcommand
        .setName("add")
        .setDescription("Add a new repeating reminder")
        .addStringOption((option) =>
          option
            .setName("text")
            .setDescription("The message to repeat")
            .setRequired(true)
            .setMaxLength(2000)
        )
        .addIntegerOption((option) =>
          option
            .setName("every")
            .setDescription("Interval in minutes (e.g., 240 = every 4 hours)")
            .setRequired(true)
            .setMinValue(1)
            .setMaxValue(1440)
        )
        .addStringOption((option) =>
          option
            .setName("from")
            .setDescription("Start time in 24h format (e.g., 10:00)")
            .setRequired(true)
        )
        .addStringOption((option) =>
          option
            .setName("to")
            .setDescription("End time in 24h format (e.g., 23:00)")
            .setRequired(true)
        )
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("list")
        .setDescription("List all active reminders in this server")
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("delete")
        .setDescription("Delete a reminder by ID")
        .addIntegerOption((option) =>
          option
            .setName("id")
            .setDescription("Reminder ID to delete")
            .setRequired(true)
        )
    ),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const guildId = interaction.guildId;

    if (!guildId) {
      await interaction.reply({
        content: errors.guildOnly(),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    // Reminders are guild-wide: they run in the main scope.
    const scope: Scope = { guildId };
    const subcommand = interaction.options.getSubcommand();

    if (subcommand === "add") {
      await handleAddReminder(interaction, scope);
    } else if (subcommand === "list") {
      if (!(await requireAdmin(interaction))) return;
      await handleListReminders(interaction, guildId);
    } else if (subcommand === "delete") {
      await handleDeleteReminder(interaction, scope);
    }
  },
};

async function handleAddReminder(interaction: ChatInputCommandInteraction, scope: Scope): Promise<void> {
  const context = buildActionContext(interaction, scope, getScopeConfig(scope));
  const input = {
    channelId: interaction.channelId,
    text: interaction.options.getString("text", true),
    intervalMinutes: interaction.options.getInteger("every", true),
    fromTime: interaction.options.getString("from", true),
    toTime: interaction.options.getString("to", true),
  };
  const result = await runInScope(scope, () => executeReminderAddAction(context, input));
  await interaction.reply({
    content: result.success ? result.confirmText : result.error,
    flags: MessageFlags.Ephemeral,
  });
}

async function handleListReminders(
  interaction: ChatInputCommandInteraction,
  guildId: string
): Promise<void> {
  const reminders = getRemindersForGuild(guildId);

  if (reminders.length === 0) {
    await interaction.reply({
      content: "No active reminders in this server.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const lines = reminders.map((r) => {
    const nextFire = getNextFireTime(r);
    const nextFireTimestamp = Math.floor(nextFire / 1000);
    const textPreview = r.text.length > 50 ? r.text.slice(0, 47) + "..." : r.text;
    return `**#${r.id}** | Every ${formatInterval(r.intervalMinutes)} | ${r.fromTime}-${r.toTime} | <#${r.channelId}>\n` +
      `\`${textPreview}\`\n` +
      `Next: <t:${nextFireTimestamp}:R>`;
  });

  await interaction.reply({
    content: `**Active Reminders:**\n\n${lines.join("\n\n")}`,
    flags: MessageFlags.Ephemeral,
  });
}

async function handleDeleteReminder(interaction: ChatInputCommandInteraction, scope: Scope): Promise<void> {
  const context = buildActionContext(interaction, scope, getScopeConfig(scope));
  const id = interaction.options.getInteger("id", true);
  const result = await runInScope(scope, () => executeReminderDeleteAction(context, { id }));
  await interaction.reply({
    content: result.success ? result.confirmText : result.error,
    flags: MessageFlags.Ephemeral,
  });
}
