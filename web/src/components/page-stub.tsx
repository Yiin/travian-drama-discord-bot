import { Construction } from "lucide-react";
import { PAGES, type Page } from "@/lib/pages";
import { PageHeader } from "./page-header";
import { EmptyState } from "./states";

/**
 * Placeholder for a page another lane fills in. It keeps the route, the nav
 * entry and the page title in place, so links from the rest of the app work.
 */
export function PageStub({ page, description }: { page: Page; description: string }) {
  const { label, icon } = PAGES[page];
  return (
    <>
      <PageHeader title={label} description={description} />
      <EmptyState icon={icon ?? Construction} title="This page is on its way">
        Until it lands, use the bot's commands in Discord. Everything you do there shows up here.
      </EmptyState>
    </>
  );
}
