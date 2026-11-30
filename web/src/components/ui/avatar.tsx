import { useState } from "react";
import { cn } from "@/lib/utils";

/** Image with initials as the fallback (no image, or it fails to load). */
export function Avatar({ src, name, className, square }: { src?: string | null; name: string; className?: string; square?: boolean }) {
  const [failed, setFailed] = useState(false);
  const initials = name
    .split(/\s+/)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <span
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center overflow-hidden bg-accent text-xs font-semibold text-muted-foreground select-none",
        square ? "rounded-lg" : "rounded-full",
        className,
      )}
    >
      {src && !failed ? <img src={src} alt="" className="size-full object-cover" onError={() => setFailed(true)} /> : initials}
    </span>
  );
}
