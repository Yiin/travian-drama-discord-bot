import type { WorldInfo } from "@server/services/worlds";
import { NativeSelect } from "@/components/ui/native-select";

/**
 * Game world picker for stats views. `value` is the picked past world, or
 * undefined for the current one; picking the current world clears it.
 */
export function WorldPicker({ worlds, value, onChange }: { worlds: WorldInfo[]; value?: string; onChange: (world: string | undefined) => void }) {
  const current = worlds.find((w) => w.current);
  return (
    <NativeSelect
      aria-label="Game world"
      className="max-sm:w-full sm:w-auto"
      value={value ?? current?.id ?? ""}
      onChange={(e) => {
        const picked = worlds.find((w) => w.id === e.target.value);
        onChange(picked && !picked.current ? picked.id : undefined);
      }}
    >
      {worlds.map((w) => (
        <option key={w.id} value={w.id}>
          {w.current ? `${w.label} (current)` : w.label}
        </option>
      ))}
    </NativeSelect>
  );
}
