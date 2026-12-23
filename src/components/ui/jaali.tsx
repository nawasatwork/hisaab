import { useId } from "react";

/**
 * Jaali lattice (ADR 0006): interlocking circles, as on Mughal-era carved
 * screens. Decorative only. Fades out from one corner so it never competes
 * with content.
 */
export function Jaali({ opacity = 0.16, cell = 28 }: { opacity?: number; cell?: number }) {
  const id = useId().replace(/:/g, "");
  const r = cell / 2;
  return (
    <svg className="pointer-events-none absolute inset-0 size-full" aria-hidden>
      <defs>
        <pattern id={`${id}-p`} width={cell} height={cell} patternUnits="userSpaceOnUse">
          {[
            [0, 0],
            [cell, 0],
            [0, cell],
            [cell, cell],
            [r, r],
          ].map(([cx, cy]) => (
            <circle
              key={`${cx}-${cy}`}
              cx={cx}
              cy={cy}
              r={r}
              fill="none"
              strokeWidth="1"
              className="stroke-lattice"
            />
          ))}
        </pattern>
        <linearGradient id={`${id}-g`} x1="1" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="white" stopOpacity="0.9" />
          <stop offset="0.7" stopColor="white" stopOpacity="0" />
        </linearGradient>
        <mask id={`${id}-m`}>
          <rect width="100%" height="100%" fill={`url(#${id}-g)`} />
        </mask>
      </defs>
      <rect
        width="100%"
        height="100%"
        fill={`url(#${id}-p)`}
        mask={`url(#${id}-m)`}
        opacity={opacity}
      />
    </svg>
  );
}
