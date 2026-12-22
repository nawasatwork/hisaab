import type { CSSProperties, ReactNode } from "react";

export type Palette = Record<string, string>;

/** Turn a palette into scoped CSS custom properties: { bg: "#fff" } becomes { "--bg": "#fff" }. */
export function paletteVars(palette: Palette): CSSProperties {
  return Object.fromEntries(
    Object.entries(palette).map(([key, value]) => [`--${key}`, value]),
  ) as CSSProperties;
}

/** A phone-sized frame. Each theme gets its own frame so light and dark sit side by side. */
export function PhoneFrame({
  label,
  palette,
  children,
}: {
  label: string;
  palette: Palette;
  children: ReactNode;
}) {
  return (
    <figure className="flex flex-col items-center gap-3">
      <div
        style={paletteVars(palette)}
        className="w-[min(100%,380px)] overflow-hidden rounded-[2.25rem] border border-black/10 bg-(--bg) text-(--ink) shadow-[0_30px_60px_-20px_rgba(0,0,0,0.35)] ring-8 ring-neutral-900/90"
      >
        {children}
      </div>
      <figcaption className="text-sm text-neutral-600">{label}</figcaption>
    </figure>
  );
}

export type Mood = {
  letter: string;
  name: string;
  tagline: string;
  tone: string;
  type: string;
  shape: string;
  touch: string;
  motion: string;
  swatches: { name: string; light: string; dark: string }[];
};

/** The written half of a direction: what it should feel like and why. */
export function MoodNote({ mood }: { mood: Mood }) {
  return (
    <section className="mx-auto max-w-3xl space-y-5">
      <header className="space-y-1">
        <p className="text-sm font-medium tracking-wide text-neutral-500 uppercase">
          Direction {mood.letter}
        </p>
        <h1 className="text-3xl font-semibold tracking-tight text-neutral-900">{mood.name}</h1>
        <p className="text-lg text-neutral-700">{mood.tagline}</p>
      </header>
      <dl className="grid gap-x-8 gap-y-3 text-[15px] sm:grid-cols-2">
        {(
          [
            ["Tone", mood.tone],
            ["Type", mood.type],
            ["Shape", mood.shape],
            ["Pakistani touch", mood.touch],
            ["Motion personality", mood.motion],
          ] as const
        ).map(([term, detail]) => (
          <div key={term}>
            <dt className="font-medium text-neutral-900">{term}</dt>
            <dd className="text-neutral-700">{detail}</dd>
          </div>
        ))}
      </dl>
      <ul className="flex flex-wrap gap-3" aria-label="Palette">
        {mood.swatches.map((s) => (
          <li key={s.name} className="flex items-center gap-2 text-sm text-neutral-700">
            <span className="flex overflow-hidden rounded-full border border-black/10">
              <span className="block size-6" style={{ background: s.light }} />
              <span className="block size-6" style={{ background: s.dark }} />
            </span>
            {s.name}
          </li>
        ))}
      </ul>
    </section>
  );
}
