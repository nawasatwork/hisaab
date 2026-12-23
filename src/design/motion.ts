/**
 * Hisaab's motion language: a small set of named springs and easings, used
 * everywhere. Motion explains change: where something came from, where it
 * went, what just happened.
 *
 * Personality (ADR 0006, "Jaali"): smooth and physical, never bouncy. Every
 * spring here is critically damped or overdamped (damping ratio >= 1), which
 * means it settles without overshooting. motion.test.ts proves it.
 *
 * Damping ratio for a spring: zeta = damping / (2 * sqrt(stiffness * mass)).
 */

export type SpringToken = {
  type: "spring";
  stiffness: number;
  damping: number;
  mass: number;
};

function spring(stiffness: number, damping: number, mass = 1): SpringToken {
  return { type: "spring", stiffness, damping, mass };
}

export const springs = {
  /** Taps, toggles, small state changes. Fast and crisp. */
  snappy: spring(520, 46),
  /** Sheets, dialogs, rows entering or leaving. The default. */
  smooth: spring(320, 36),
  /** Numbers rolling, large surfaces, page-level movement. Unhurried. */
  gentle: spring(170, 27),
} as const;

export type SpringName = keyof typeof springs;

/** For CSS-driven transitions; mirrors the tokens in globals.css. */
export const durations = { tap: 0.12, base: 0.22, slow: 0.36 } as const;
export const easings = {
  glide: [0.22, 1, 0.36, 1] as const,
  exit: [0.4, 0, 1, 1] as const,
};

/**
 * Reduced motion is calmer, not absent: movement becomes a short opacity
 * fade, so changes are still visible but nothing travels across the screen.
 */
export const reducedFade = { type: "tween", duration: 0.16, ease: "linear" } as const;

export function dampingRatio(s: SpringToken): number {
  return s.damping / (2 * Math.sqrt(s.stiffness * s.mass));
}
