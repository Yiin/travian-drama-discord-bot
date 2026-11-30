import { createRootRouteWithContext, Link, Outlet } from "@tanstack/react-router";
import type { QueryClient } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { Compass } from "lucide-react";
import { EmptyState } from "@/components/states";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useTheme } from "@/lib/theme";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: Root,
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

function NotFound() {
  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <EmptyState icon={Compass} title="Page not found">
        <p>This address does not lead anywhere.</p>
        <Button asChild variant="primary" size="sm" className="mt-4">
          <Link to="/servers">Go to your servers</Link>
        </Button>
      </EmptyState>
    </div>
  );
}
