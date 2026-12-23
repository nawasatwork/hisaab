"use client";

import { useForcedReducedMotion, setForceReducedMotion } from "@/design/reduced-motion";
import { setThemePreference, useThemePreference, type ThemePreference } from "@/design/theme";
import { cn } from "@/lib/cn";

const THEMES: { value: ThemePreference; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/** Sticky bar: theme preference (radio group) and a reduced-motion switch. */
export function Controls() {
  const theme = useThemePreference();
  const reduced = useForcedReducedMotion();

  return (
    <div className="sticky top-0 z-10 -mx-5 mb-8 flex flex-wrap items-center justify-between gap-3 border-b border-border bg-bg/90 px-5 py-3 backdrop-blur">
      <fieldset className="flex rounded-control bg-surface-sunken p-1">
        <legend className="sr-only">Theme</legend>
        {THEMES.map(({ value, label }) => (
          <label
            key={value}
            className={cn(
              "relative cursor-pointer rounded-[0.625rem] px-3 py-1.5 text-sm font-medium transition-colors duration-tap",
              "has-focus-visible:outline-2 has-focus-visible:outline-primary",
              theme === value ? "bg-surface text-ink shadow-card" : "text-muted hover:text-ink",
            )}
          >
            <input
              type="radio"
              name="theme"
              value={value}
              checked={theme === value}
              onChange={() => setThemePreference(value)}
              className="sr-only"
            />
            {label}
          </label>
        ))}
      </fieldset>

      <button
        type="button"
        role="switch"
        aria-checked={reduced}
        onClick={() => setForceReducedMotion(!reduced)}
        className="flex min-h-11 items-center gap-2.5 rounded-control px-1 text-sm font-medium"
      >
        Reduce motion
        <span
          aria-hidden
          className={cn(
            "relative h-7 w-12 rounded-full border transition-colors duration-base",
            reduced ? "border-primary bg-primary" : "border-border-strong bg-surface-sunken",
          )}
        >
          <span
            className={cn(
              "absolute top-0.5 left-0.5 size-5.5 rounded-full shadow-card transition-transform duration-base ease-glide reduced:transition-none",
              reduced ? "translate-x-5 bg-on-primary" : "translate-x-0 bg-surface",
            )}
          />
        </span>
      </button>
    </div>
  );
}
