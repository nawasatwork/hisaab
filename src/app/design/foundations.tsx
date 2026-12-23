"use client";

import { m } from "motion/react";
import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Amount } from "@/components/ui/amount";
import { contrastRatio } from "@/design/contrast";
import { dampingRatio, reducedFade, springs, type SpringName } from "@/design/motion";
import { usePrefersCalmMotion } from "@/design/reduced-motion";

export function Section({
  title,
  intro,
  children,
}: {
  title: string;
  intro?: string;
  children: ReactNode;
}) {
  const id = `s-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <section className="mb-14" aria-labelledby={id}>
      <h2 id={id} className="text-xl font-semibold tracking-tight">
        {title}
      </h2>
      {intro && <p className="mt-1 text-[15px] text-muted">{intro}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

/* ---------- Colour ---------- */

type Swatch = { token: string; on: string; role: string };

const SWATCHES: Swatch[] = [
  { token: "bg", on: "ink", role: "Page" },
  { token: "surface", on: "ink", role: "Cards, sheets" },
  { token: "surface-sunken", on: "muted", role: "Wells, inputs" },
  { token: "ink", on: "bg", role: "Body text" },
  { token: "muted", on: "bg", role: "Secondary text" },
  { token: "primary", on: "on-primary", role: "Mehndi: actions" },
  { token: "primary-soft", on: "primary", role: "Selected, hover" },
  { token: "accent", on: "surface", role: "Henna: highlights" },
  { token: "positive-soft", on: "positive", role: "You are owed" },
  { token: "negative-soft", on: "negative", role: "You owe" },
  { token: "warning-soft", on: "warning", role: "Pending sync" },
  { token: "primary-hover", on: "on-primary", role: "Hover, pressed" },
];

/** Contrast, or null if a value isn't a hex colour (never crash a reference page). */
function safeRatio(a: string, b: string): number | null {
  try {
    return contrastRatio(a, b);
  } catch {
    return null;
  }
}

// The resolved theme lives on <html data-theme>; re-read tokens when it changes.
function subscribeTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}
const readTheme = () => document.documentElement.getAttribute("data-theme");

function useTokens(): ((token: string) => string) | null {
  const theme = useSyncExternalStore(subscribeTheme, readTheme, () => null);
  return useMemo(() => {
    if (!theme) return null;
    const style = getComputedStyle(document.documentElement);
    return (token: string) => style.getPropertyValue(`--${token}`).trim();
  }, [theme]);
}

function Colours() {
  const read = useTokens();
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {SWATCHES.map(({ token, on, role }) => {
        const bg = read?.(token);
        const fg = read?.(on);
        const ratio = bg && fg ? safeRatio(bg, fg) : null;
        return (
          <li key={token} className="overflow-hidden rounded-card border border-border bg-surface">
            <div
              className="flex h-20 items-end justify-between px-3 pb-2"
              style={{ background: `var(--${token})`, color: `var(--${on})` }}
            >
              <span className="text-lg font-semibold">Aa</span>
              <span className="font-mono text-xs">{ratio ? `${ratio.toFixed(1)}:1` : " "}</span>
            </div>
            <div className="px-3 py-2">
              <p className="font-mono text-[13px]">{token}</p>
              <p className="text-[13px] text-muted">{role}</p>
              <p className="font-mono text-xs text-muted">{bg ?? " "}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/* ---------- Type ---------- */

function Type() {
  return (
    <div className="space-y-5 rounded-card bg-surface p-5 shadow-card">
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
        <Amount paisa={1_234_550} size="lg" tone="neutral" roll={false} />
        <Amount paisa={-45_000} size="md" signed roll={false} />
        <Amount paisa={82_000} size="sm" signed roll={false} />
      </div>
      <p className="text-sm text-muted">
        Amounts: Geist Mono, tabular figures, sizes amount-lg / md / sm. Paisa shown only when
        non-zero. A true minus sign (U+2212), never a hyphen.
      </p>
      <div className="flex items-baseline gap-4 border-t border-border pt-5" lang="ur">
        <Amount paisa={1_234_550} size="md" tone="neutral" numerals="arabext" roll={false} />
        <span className="text-sm text-muted" lang="en">
          Urdu numerals (۰–۹), loaded only when used.
        </span>
      </div>
      <div className="space-y-1 border-t border-border pt-5">
        <p className="text-3xl font-semibold tracking-tight">Flat 4B, Gulberg</p>
        <p className="text-xl font-semibold">This month</p>
        <p className="text-base">Body text is 16px Geist, so inputs never trigger zoom on iOS.</p>
        <p className="text-sm text-muted">Secondary text, 14px, muted.</p>
      </div>
    </div>
  );
}

/* ---------- Shape and elevation ---------- */

function Shape() {
  const items = [
    ["rounded-control", "Control · 14px", "shadow-none"],
    ["rounded-card", "Card · 20px", "shadow-card"],
    ["rounded-sheet", "Sheet · 28px", "shadow-float"],
  ] as const;
  return (
    <div className="grid grid-cols-3 gap-3">
      {items.map(([radius, label, shadow]) => (
        <div
          key={radius}
          className={`${radius} ${shadow} flex h-24 items-end border border-border bg-surface p-3 text-[13px] text-muted`}
        >
          {label}
        </div>
      ))}
    </div>
  );
}

/* ---------- Motion ---------- */

const SPRING_NOTES: Record<SpringName, string> = {
  snappy: "Taps, toggles",
  smooth: "Sheets, dialogs, rows",
  gentle: "Numbers, large surfaces",
};

function Motion() {
  const [far, setFar] = useState(false);
  const calm = usePrefersCalmMotion();
  return (
    <div className="rounded-card bg-surface p-5 shadow-card">
      <div className="space-y-4">
        {(Object.keys(springs) as SpringName[]).map((name) => (
          <div key={name}>
            <div className="mb-1.5 flex justify-between text-[13px]">
              <span>
                <span className="font-mono">{name}</span>{" "}
                <span className="text-muted">· {SPRING_NOTES[name]}</span>
              </span>
              <span className="font-mono text-muted">
                ζ = {dampingRatio(springs[name]).toFixed(2)}
              </span>
            </div>
            <div className="relative h-9 rounded-full bg-surface-sunken">
              {/* The wrapper spans exactly the travel distance, so x: "100%" lands at the end. */}
              <m.div
                aria-hidden
                className="absolute inset-y-1 right-8 left-1"
                initial={false}
                animate={
                  calm
                    ? { x: far ? "100%" : "0%", opacity: far ? 1 : 0.6 }
                    : { x: far ? "100%" : "0%" }
                }
                transition={calm ? reducedFade : springs[name]}
              >
                <div className="size-7 rounded-full bg-primary" />
              </m.div>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-5 flex items-center justify-between gap-4">
        <p className="text-sm text-muted">
          {calm
            ? "Reduced motion: no travel easing, a short fade instead."
            : "Every spring has ζ ≥ 1, so nothing overshoots or bounces."}
        </p>
        <button
          type="button"
          onClick={() => setFar((f) => !f)}
          className="h-11 shrink-0 rounded-control border border-border-strong px-4 text-[15px] font-medium hover:bg-surface-sunken"
        >
          Play
        </button>
      </div>
    </div>
  );
}

export function Foundations() {
  return (
    <>
      <Section
        title="Colour"
        intro="Mehndi green and henna on warm neutrals. Ratios are live for the current theme; CI fails any text pair below 4.5:1."
      >
        <Colours />
      </Section>
      <Section title="Type">
        <Type />
      </Section>
      <Section title="Shape and elevation">
        <Shape />
      </Section>
      <Section
        title="Motion"
        intro="Three named springs, all critically damped. Motion explains change; it never decorates."
      >
        <Motion />
      </Section>
    </>
  );
}
