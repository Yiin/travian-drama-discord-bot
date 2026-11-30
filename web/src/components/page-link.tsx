import { Link } from "@tanstack/react-router";
import { pageRoute, type Page } from "@/lib/pages";
import { useScope } from "@/lib/scope";

/**
 * A link to one of the app's pages in the current server and confed. Sets
 * `data-status="active"` on the current page, which the nav styles use.
 */
export function PageLink({ page, children, ...props }: { page: Page } & Omit<React.ComponentProps<"a">, "href">) {
  const scope = useScope();
  const params = scope ? { guild: scope.guild.id, confed: scope.confed } : {};
  // One cast for all pages: the route is picked at runtime from the page name.
  return (
    <Link to={pageRoute(page) as "/help"} params={params as never} activeOptions={{ exact: page === "home" }} {...props}>
      {children}
    </Link>
  );
}
