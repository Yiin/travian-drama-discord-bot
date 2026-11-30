import { useState } from "react";
import { Check, Copy, Map, Swords } from "lucide-react";
import { formatCoords, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

/** What the map data knows about a village (`getVillageAt`). Every field but the coordinates may be missing. */
export interface VillageInfo {
  x: number;
  y: number;
  name?: string;
  player?: string;
  alliance?: string;
  population?: number;
  /** Rally-point link (`getRallyPointLink`), opens the send-troops screen in game. */
  rallyUrl?: string;
  /** Map link (`getMapLink`). */
  mapUrl?: string;
}

/**
 * Coordinates as a chip: village name and coordinates, with owner, alliance,
 * population and the rally-point link one tap away.
 */
export function VillageChip({ village, className }: { village: VillageInfo; className?: string }) {
  const coords = formatCoords(village.x, village.y);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(coords);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked: the coordinates are on screen anyway.
    }
  };
  return (
    <Popover>
      <PopoverTrigger
        className={cn(
          "group inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-md border bg-background/60 py-0.5 pr-2 pl-1 text-left text-sm transition-colors [@media(hover:hover)]:hover:border-ring/60 [@media(hover:hover)]:hover:bg-accent",
          className,
        )}
      >
        <span className="rounded bg-muted px-1.5 py-px font-mono text-xs text-muted-foreground tabular-nums">{coords}</span>
        <span className="truncate font-medium">{village.name ?? "Unknown village"}</span>
        {village.player ? <span className="hidden truncate text-muted-foreground sm:inline">· {village.player}</span> : null}
      </PopoverTrigger>
      <PopoverContent className="grid gap-3">
        <div className="grid gap-0.5">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-semibold">{village.name ?? "Unknown village"}</span>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">{coords}</span>
          </div>
          {village.player ? (
            <span className="text-sm text-muted-foreground">
              {village.player}
              {village.alliance ? ` · ${village.alliance}` : ""}
              {village.population !== undefined ? ` · ${formatNumber(village.population)} pop` : ""}
            </span>
          ) : (
            <span className="text-sm text-muted-foreground">No village on the map data at these coordinates.</span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {village.rallyUrl ? (
            <Button asChild size="sm" variant="primary">
              <a href={village.rallyUrl} target="_blank" rel="noreferrer">
                <Swords /> Send troops
              </a>
            </Button>
          ) : null}
          {village.mapUrl ? (
            <Button asChild size="sm" variant="outline">
              <a href={village.mapUrl} target="_blank" rel="noreferrer">
                <Map /> Map
              </a>
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={copy}>
            {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
