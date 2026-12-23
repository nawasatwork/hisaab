import { cn } from "@/lib/cn";

// Soft tints that all keep ink text above 4.5:1 (proved by contrast.test.ts).
const TINTS = [
  "bg-primary-soft",
  "bg-positive-soft",
  "bg-warning-soft",
  "bg-negative-soft",
  "bg-surface-sunken",
] as const;

/** Same name, same colour, on every screen and every device. */
export function tintFor(name: string): (typeof TINTS)[number] {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return TINTS[hash % TINTS.length]!;
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "?";
  const last = parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "";
  return (first + last).toUpperCase();
}

/** "Ayesha", "Ayesha and Bilal", "Ayesha, Bilal and 3 others". */
export function describeGroup(names: string[], shown: number): string {
  if (names.length === 0) return "No members";
  if (names.length === 1) return names[0]!;
  const visible = names.slice(0, shown);
  const rest = names.length - visible.length;
  if (rest === 0) return `${visible.slice(0, -1).join(", ")} and ${visible.at(-1)}`;
  return `${visible.join(", ")} and ${rest} ${rest === 1 ? "other" : "others"}`;
}

export type AvatarStackProps = {
  names: string[];
  /** How many avatars to draw before "+N". */
  max?: number;
  size?: "sm" | "md";
};

export function AvatarStack({ names, max = 4, size = "md" }: AvatarStackProps) {
  const shown = names.slice(0, max);
  const overflow = names.length - shown.length;
  const box = size === "sm" ? "size-7 text-[11px]" : "size-9 text-[13px]";

  return (
    <span role="img" aria-label={describeGroup(names, max)} className="flex -space-x-2">
      {shown.map((name) => (
        <span
          key={name}
          aria-hidden
          className={cn(
            "grid place-items-center rounded-full border-2 border-surface font-semibold text-ink",
            box,
            tintFor(name),
          )}
        >
          {initialsOf(name)}
        </span>
      ))}
      {overflow > 0 && (
        <span
          aria-hidden
          className={cn(
            "grid place-items-center rounded-full border-2 border-surface bg-surface-sunken font-semibold text-muted",
            box,
          )}
        >
          +{overflow}
        </span>
      )}
    </span>
  );
}
