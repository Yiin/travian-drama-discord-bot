import { NativeSelect } from "@/components/ui/native-select";
import type { ChannelOption, SetupData } from "./api";

/** Text channels grouped under their Discord category, as Discord's channel select shows them. */
export function ChannelSelect({
  channels,
  categories,
  value,
  onChange,
  placeholder = "Pick a channel",
  ...props
}: {
  channels: ChannelOption[];
  categories: SetupData["categories"];
  value: string;
  onChange: (channelId: string) => void;
  placeholder?: string;
} & Omit<React.ComponentProps<"select">, "value" | "onChange">) {
  const name = new Map(categories.map((c) => [c.id, c.name]));
  const groups = new Map<string, ChannelOption[]>();
  for (const ch of channels) {
    const key = ch.parentId ?? "";
    groups.set(key, [...(groups.get(key) ?? []), ch]);
  }
  return (
    <NativeSelect value={value} onChange={(e) => onChange(e.target.value)} {...props}>
      <option value="" disabled>
        {placeholder}
      </option>
      {[...groups].map(([parent, list]) => {
        const options = list.map((ch) => (
          <option key={ch.id} value={ch.id}>
            #{ch.name}
          </option>
        ));
        return parent ? (
          <optgroup key={parent} label={name.get(parent) ?? "Other"}>
            {options}
          </optgroup>
        ) : (
          options
        );
      })}
    </NativeSelect>
  );
}
