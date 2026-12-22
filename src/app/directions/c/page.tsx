import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { CheckIcon, ExpenseIcon, PlusIcon } from "../_shared/icons";
import { MoodNote, PhoneFrame, type Mood, type Palette } from "../_shared/frame";
import { digits, rs, sample, urduDigits } from "../_shared/sample";

export const metadata: Metadata = { title: "Direction C · Jaali" };

const sans = Geist({ subsets: ["latin"], variable: "--font-c-sans" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-c-mono" });

const light: Palette = {
  bg: "#F2F4F1",
  surface: "#FFFFFF",
  ink: "#14201C",
  muted: "#5B6B65",
  border: "#DDE3DE",
  primary: "#2E5E4E",
  onPrimary: "#FFFFFF",
  accent: "#9A5225",
  positive: "#2E7D5B",
  negative: "#B0413E",
  lattice: "#2E5E4E",
};

const dark: Palette = {
  bg: "#0C1110",
  surface: "#141B19",
  ink: "#E7EEEA",
  muted: "#93A39C",
  border: "#23302C",
  primary: "#7CC4A8",
  onPrimary: "#0C1110",
  accent: "#E39A64",
  positive: "#6FD3A4",
  negative: "#F08A84",
  lattice: "#7CC4A8",
};

const mood: Mood = {
  letter: "C",
  name: "Jaali",
  tagline: "Light through a carved screen. Calm, precise, quietly premium.",
  tone: "Composed and clear. The app that never makes money feel stressful. Lets the numbers speak.",
  type: "Geist for text, Geist Mono for amounts, so digits align like a statement. Optional Urdu numerals (۴٬۱۸۰).",
  shape:
    "Generous 20px cards, hairline borders, soft depth, lots of air. Small bars show who owes what at a glance.",
  touch:
    "A jaali lattice (as on Mughal-era screens) embossed faintly behind the balance; Urdu numerals as a quiet second reading.",
  motion:
    "Smooth and physical: content glides with critically damped springs, numbers tick digit by digit, nothing overshoots.",
  swatches: [
    { name: "Mehndi green", light: light.primary!, dark: dark.primary! },
    { name: "Henna", light: light.accent!, dark: dark.accent! },
    { name: "Stone", light: light.bg!, dark: dark.bg! },
    { name: "Owed", light: light.positive!, dark: dark.positive! },
  ],
};

/** Jaali lattice: interlocking circles, the classic carved-screen repeat. */
function Jaali({ id }: { id: string }) {
  return (
    <svg className="pointer-events-none absolute inset-0 size-full" aria-hidden>
      <defs>
        <pattern id={id} width="28" height="28" patternUnits="userSpaceOnUse">
          {[
            [0, 0],
            [28, 0],
            [0, 28],
            [28, 28],
            [14, 14],
          ].map(([cx, cy]) => (
            <circle
              key={`${cx}-${cy}`}
              cx={cx}
              cy={cy}
              r="14"
              fill="none"
              strokeWidth="1"
              style={{ stroke: "var(--lattice)" }}
            />
          ))}
        </pattern>
        <linearGradient id={`${id}-fade`} x1="1" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="white" stopOpacity="0.9" />
          <stop offset="0.7" stopColor="white" stopOpacity="0" />
        </linearGradient>
        <mask id={`${id}-mask`}>
          <rect width="100%" height="100%" fill={`url(#${id}-fade)`} />
        </mask>
      </defs>
      <rect
        width="100%"
        height="100%"
        fill={`url(#${id})`}
        mask={`url(#${id}-mask)`}
        opacity="0.16"
      />
    </svg>
  );
}

function Screen({ id }: { id: string }) {
  const monoFont = { fontFamily: "var(--font-c-mono)" };
  const max = Math.max(...sample.balances.map((b) => b.paisa));
  return (
    <div style={{ fontFamily: "var(--font-c-sans)" }} className="text-[15px]">
      <header className="flex items-center justify-between px-5 pt-6 pb-4">
        <div>
          <h2 className="text-[22px] font-semibold tracking-tight">{sample.group}</h2>
          <p className="text-[13px] text-(--muted)">
            {sample.place} · {sample.members.length} people
          </p>
        </div>
        <span className="flex items-center gap-1.5 text-[13px] text-(--muted)">
          <span className="size-2 rounded-full bg-(--positive)" aria-hidden />
          Synced
        </span>
      </header>

      <section className="relative mx-4 overflow-hidden rounded-[20px] border border-(--border) bg-(--surface) p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_8px_24px_-12px_rgba(0,0,0,0.12)]">
        <Jaali id={`${id}-jaali`} />
        <div className="relative">
          <p className="text-[13px] text-(--muted)">You are owed</p>
          <p className="mt-1 flex items-baseline gap-2 tabular-nums">
            <span className="text-base text-(--muted)">Rs</span>
            <span
              style={monoFont}
              className="text-[44px] leading-none font-medium tracking-tight text-(--ink)"
            >
              {digits(sample.owedToYouPaisa)}
            </span>
          </p>
          <p lang="ur" dir="rtl" className="mt-1 text-left text-sm text-(--muted)">
            {urduDigits(sample.owedToYouPaisa)} روپے
          </p>

          <ul className="mt-5 space-y-3" aria-label="Balances">
            {sample.balances.map((b) => (
              <li key={b.name} className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-3">
                <span className="text-sm">{b.name}</span>
                <span className="h-1.5 overflow-hidden rounded-full bg-(--border)">
                  <span
                    className="block h-full rounded-full bg-(--positive)"
                    style={{ width: `${max ? (b.paisa / max) * 100 : 0}%` }}
                  />
                </span>
                <span style={monoFont} className="text-sm text-(--muted) tabular-nums">
                  {b.paisa ? digits(b.paisa) : "settled"}
                </span>
              </li>
            ))}
          </ul>

          <div className="mt-5 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              className="rounded-[14px] bg-(--primary) py-3 font-medium text-(--onPrimary)"
            >
              Settle up
            </button>
            <button
              type="button"
              className="rounded-[14px] border border-(--border) py-3 font-medium text-(--ink)"
            >
              Details
            </button>
          </div>
        </div>
      </section>

      <section className="px-4 pt-7">
        <div className="flex items-center justify-between px-1 pb-2">
          <h3 className="text-[13px] font-medium tracking-wide text-(--muted) uppercase">
            Activity
          </h3>
          <span className="text-[13px] text-(--accent)">See all</span>
        </div>
        <ul className="divide-y divide-(--border) overflow-hidden rounded-[20px] border border-(--border) bg-(--surface)">
          {sample.expenses.map((e) => (
            <li key={e.id} className="flex items-center gap-3 px-4 py-3.5">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[color-mix(in_srgb,var(--primary)_12%,transparent)] text-(--primary)">
                <ExpenseIcon name={e.icon} size={20} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{e.title}</span>
                <span className="block text-[13px] text-(--muted)">
                  {e.payer} paid {rs(e.totalPaisa)} · {e.when}
                </span>
              </span>
              <span
                style={monoFont}
                className={`text-[15px] tabular-nums ${
                  e.yourShare.kind === "lent" ? "text-(--positive)" : "text-(--negative)"
                }`}
              >
                {e.yourShare.kind === "lent" ? "+" : "−"}
                {digits(e.yourShare.paisa)}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="mx-4 mt-4 flex items-center gap-3 rounded-[20px] border border-(--border) px-4 py-3">
        <span className="grid size-7 place-items-center rounded-full border border-(--positive) text-(--positive)">
          <CheckIcon size={14} />
        </span>
        <span className="flex-1 text-sm">
          <span className="font-medium">{sample.settledGroup.name}</span>
          <span className="text-(--muted)"> · all settled</span>
        </span>
      </section>

      <div className="sticky bottom-0 flex justify-center px-5 pt-5 pb-5">
        <button
          type="button"
          className="flex items-center gap-2 rounded-full bg-(--primary) py-3.5 pr-6 pl-5 font-medium text-(--onPrimary) shadow-[0_10px_30px_-10px_rgba(0,0,0,0.45)]"
        >
          <PlusIcon size={20} />
          Add expense
        </button>
      </div>
    </div>
  );
}

export default function DirectionC() {
  return (
    <div className={`${sans.variable} ${mono.variable} space-y-10`}>
      <MoodNote mood={mood} />
      <div className="mx-auto grid max-w-4xl justify-items-center gap-10 md:grid-cols-2">
        <PhoneFrame label="Light" palette={light}>
          <Screen id="c-light" />
        </PhoneFrame>
        <PhoneFrame
          label="Dark, designed rather than inverted: lamplit stone, soft mint"
          palette={dark}
        >
          <Screen id="c-dark" />
        </PhoneFrame>
      </div>
    </div>
  );
}
