import { createFileRoute } from "@tanstack/react-router";
import { RemindersPage } from "@/pages/reminders/reminders-page";

/** Reminders (design "UX outline", admins): repeating channel messages. */
export const Route = createFileRoute("/g/$guild/reminders")({
  component: RemindersPage,
});
