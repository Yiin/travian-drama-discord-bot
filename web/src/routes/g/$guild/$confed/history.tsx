import { createFileRoute } from "@tanstack/react-router";
import { HistoryPage } from "@/pages/history/history-page";

export const Route = createFileRoute("/g/$guild/$confed/history")({
  component: HistoryPage,
});
