import { createRootRouteWithContext, Outlet, type ErrorComponentProps } from "@tanstack/react-router";
import type { QueryClient } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { SiteShell } from "@/components/app-shell";
import { RouteError, RouteNotFound } from "@/components/route-states";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useTheme } from "@/lib/theme";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: Root,
  errorComponent: RootError,
  notFoundComponent: NotFound,
});

function Root() {
  const theme = useTheme();
  return (
    <TooltipProvider delayDuration={300}>
      <Outlet />
      <Toaster
        theme={theme}
        position="bottom-right"
        offset={{ bottom: 24 }}
        mobileOffset={{ bottom: "calc(80px + env(safe-area-inset-bottom))" }}
        toastOptions={{
          classNames: {
            toast: "!font-sans !rounded-lg !border !border-border !bg-popover !text-popover-foreground !shadow-pop !gap-3 !text-sm",
            actionButton: "!h-8 !rounded-md !bg-primary !px-3 !text-[13px] !font-medium !text-primary-foreground",
            success: "[&_[data-icon]]:!text-success",
            error: "[&_[data-icon]]:!text-danger",
          },
        }}
      />
    </TooltipProvider>
  );
}

/** The root error and not-found pages replace `Root`, so they bring their own providers and the site header. */
function RootError(props: ErrorComponentProps) {
  return (
    <TooltipProvider delayDuration={300}>
      <SiteShell>
        <RouteError {...props} />
      </SiteShell>
    </TooltipProvider>
  );
}

function NotFound() {
  return (
    <SiteShell>
      <RouteNotFound />
    </SiteShell>
  );
}
