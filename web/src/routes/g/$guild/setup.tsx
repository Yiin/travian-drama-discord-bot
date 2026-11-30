import { createFileRoute } from "@tanstack/react-router";
import { SetupPage } from "@/pages/setup/setup-page";

/** Setup (design "UX outline", admins): game server, channels, confeds and permissions. */
export const Route = createFileRoute("/g/$guild/setup")({
  component: SetupPage,
});
