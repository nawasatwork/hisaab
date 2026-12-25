/**
 * The Hisaab mark (src/app/icon.svg) drawn for ImageResponse, so every app
 * icon is generated at build time from one design: no image files to keep in
 * step.
 *
 *   rounded   the "any" icon: rounded square, transparent corners
 *   full      no corners (iOS and Android cut their own shape)
 *
 * `scale` shrinks the mark toward the middle. A maskable icon must keep its
 * content inside the central circle of 80% diameter, which the full-size
 * mark overflows at the corner rings.
 */

const BRAND = "#2e5e4e";
const RING = "#e3ece8";

// Ring centres on the 64-unit grid of icon.svg, and the ring's radius and stroke.
const RINGS = [
  { x: 32, y: 32, opacity: 1 },
  { x: 20, y: 20, opacity: 0.55 },
  { x: 44, y: 20, opacity: 0.55 },
  { x: 20, y: 44, opacity: 0.55 },
  { x: 44, y: 44, opacity: 0.55 },
];
const R = 12;
const STROKE = 3;

export function IconArt({
  size,
  shape,
  scale = 1,
}: {
  size: number;
  shape: "rounded" | "full";
  scale?: number;
}) {
  const unit = (size / 64) * scale;
  const offset = (size - 64 * unit) / 2;
  return (
    <div
      style={{
        width: size,
        height: size,
        display: "flex",
        position: "relative",
        background: BRAND,
        borderRadius: shape === "rounded" ? size / 4 : 0,
      }}
    >
      {RINGS.map((ring, i) => (
        <div
          key={i}
          style={{
            position: "absolute",
            left: offset + (ring.x - R - STROKE / 2) * unit,
            top: offset + (ring.y - R - STROKE / 2) * unit,
            width: (2 * R + STROKE) * unit,
            height: (2 * R + STROKE) * unit,
            borderRadius: "50%",
            border: `${STROKE * unit}px solid ${RING}`,
            opacity: ring.opacity,
          }}
        />
      ))}
    </div>
  );
}
