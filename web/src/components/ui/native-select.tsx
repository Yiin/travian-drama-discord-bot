import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The platform `<select>`, styled like `Input`. Phones get their own picker
 * wheel for free, which beats a custom listbox for short option lists.
 */
export function NativeSelect({ className, children, ...props }: React.ComponentProps<"select">) {
  return (
    <div className={cn("relative", className)}>
      <select
        className="h-10 w-full min-w-0 appearance-none rounded-md border border-input bg-background pr-9 pl-3 text-sm outline-none transition-[border-color,box-shadow] duration-150 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 disabled:opacity-50"
        {...props}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground" />
    </div>
  );
}
