import type { Metadata } from "next";
import { Fraunces, Inter } from "next/font/google";
import { CheckIcon, ExpenseIcon, PlusIcon } from "../_shared/icons";
import { MoodNote, PhoneFrame, type Mood, type Palette } from "../_shared/frame";
import { digits, rs, sample } from "../_shared/sample";

export const metadata: Metadata = { title: "Direction A · Ajrak" };

const display = Fraunces({ subsets: ["latin"], variable: "--font-a-display" });
const body = Inter({ subsets: ["latin"], variable: "--font-a-body" });

const light: Palette = {
  bg: "#F6F0E6",
  surface: "#FFFDF8",
  ink: "#1B1A2E",
  muted: "#5C5870",
  border: "#E4D9C6",
  primary: "#23306B",
  onPrimary: "#FFFDF8",
  madder: "#A3312A",
  positive: "#1F6B4A",
  negative: "#A3312A",
  band1: "#23306B",
  band2: "#A3312A",
  band3: "#F6F0E6",
};

const dark: Palette = {
  bg: "#0E1226",
  surface: "#171C36",
  ink: "#F3ECDF",
  muted: "#A9A6BE",
  border: "#2A3050",
  primary: "#9FB0FF",
  onPrimary: "#0E1226",
  madder: "#F08A7E",
  positive: "#7FD1A3",
  negative: "#F08A7E",
  band1: "#1B2350",
  band2: "#B8473E",
  band3: "#E9DFCB",
};

const mood: Mood = {
  letter: "A",
  name: "Ajrak",
  tagline: "A family ledger book, block-printed. Warm, crafted, quietly confident.",
  tone: "Trustworthy and personal, like a well-kept khata. Calm enough for money, warm enough for friends.",
  type: "Fraunces (soft serif, used for names and amounts) with Inter for everything else. Old-style warmth, modern legibility.",
  shape:
    "Ledger rules and hairlines, modest 14px corners, numbers set in columns. Restraint does the work.",
  touch:
    "A thin block-print band in ajrak indigo and madder; 'حساب برابر' (accounts settled) on a settled group.",
  motion:
    "Unhurried and precise: rows slide in like ink settling, amounts roll on a soft spring, no bounce.",
  swatches: [
    { name: "Indigo", light: light.primary!, dark: dark.primary! },
    { name: "Madder", light: light.madder!, dark: dark.madder! },
    { name: "Cotton", light: light.bg!, dark: dark.bg! },
    { name: "Owed", light: light.positive!, dark: dark.positive! },
  ],
};

/** Ajrak-inspired block-print band: a diamond-and-star repeat. */
function AjrakBand({ id }: { id: string }) {
  return (
    <svg width="100%" height="14" aria-hidden className="block">
      <defs>
        <pattern id={id} width="28" height="14" patternUnits="userSpaceOnUse">
          <rect width="28" height="14" style={{ fill: "var(--band1)" }} />
          <polygon points="14,1 26,7 14,13 2,7" style={{ fill: "var(--band2)" }} />
          <rect
            x="11.5"
            y="4.5"
            width="5"
            height="5"
            transform="rotate(45 14 7)"
            style={{ fill: "var(--band3)" }}
          />
          <circle cx="0" cy="7" r="1.6" style={{ fill: "var(--band3)" }} />
          <circle cx="28" cy="7" r="1.6" style={{ fill: "var(--band3)" }} />
        </pattern>
      </defs>
      <rect width="100%" height="14" fill={`url(#${id})`} />
    </svg>
  );
}

function Screen({ id }: { id: string }) {
  const serif = { fontFamily: "var(--font-a-display)" };
  return (
    <div style={{ fontFamily: "var(--font-a-body)" }} className="text-[15px]">
      <AjrakBand id={`${id}-band`} />

      <header className="flex items-end justify-between px-5 pt-5 pb-4">
        <div>
          <p className="text-xs tracking-[0.14em] text-(--muted) uppercase">{sample.place}</p>
          <h2 style={serif} className="text-[30px] leading-tight font-semibold">
            {sample.group}
          </h2>
        </div>
        <ul className="flex -space-x-2" aria-label="Members">
          {sample.members.map((m, i) => (
            <li
              key={m.name}
              style={serif}
              className={`grid size-9 place-items-center rounded-full border-2 border-(--bg) text-sm font-semibold ${
                i % 2 === 0 ? "bg-(--primary) text-(--onPrimary)" : "bg-(--madder) text-(--bg)"
              }`}
            >
              {m.initial}
            </li>
          ))}
        </ul>
      </header>

      <section className="mx-5 rounded-[14px] border border-(--border) bg-(--surface) p-5">
        <p className="text-xs tracking-[0.14em] text-(--muted) uppercase">You are owed</p>
        <p style={serif} className="mt-1 flex items-baseline gap-1.5 tabular-nums">
          <span className="text-xl text-(--muted)">Rs</span>
          <span className="text-[46px] leading-none font-semibold text-(--positive)">
            {digits(sample.owedToYouPaisa)}
          </span>
        </p>
        <div className="my-4 border-t border-double border-(--border) [border-top-width:3px]" />
        <ul className="space-y-1.5 text-(--muted)">
          {sample.balances.map((b) => (
            <li key={b.name} className="flex justify-between">
              <span>
                <span className="text-(--ink)">{b.name}</span> {b.note}
              </span>
              <span className="text-(--ink) tabular-nums">{b.paisa ? rs(b.paisa) : "—"}</span>
            </li>
          ))}
        </ul>
        <div className="mt-5 flex gap-2.5">
          <button
            type="button"
            className="flex-1 rounded-xl bg-(--primary) py-3 font-medium text-(--onPrimary)"
          >
            Settle up
          </button>
          <button
            type="button"
            className="rounded-xl border border-(--border) px-5 py-3 font-medium text-(--ink)"
          >
            Remind
          </button>
        </div>
      </section>

      <section className="px-5 pt-7">
        <div className="flex items-baseline justify-between border-b border-(--border) pb-2">
          <h3 style={serif} className="text-lg font-semibold italic">
            Recent entries
          </h3>
          <span className="text-sm text-(--muted)">December</span>
        </div>
        <ul>
          {sample.expenses.map((e) => (
            <li
              key={e.id}
              className="grid grid-cols-[4.75rem_1fr_auto] items-center gap-3 border-b border-dashed border-(--border) py-3.5"
            >
              <span className="text-[11px] tracking-[0.1em] text-(--muted) uppercase">
                {e.when}
              </span>
              <span className="flex min-w-0 items-center gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-full border border-(--border) text-(--primary)">
                  <ExpenseIcon name={e.icon} size={18} />
                </span>
                <span className="min-w-0">
                  <span className="block truncate font-medium">{e.title}</span>
                  <span className="block text-[13px] text-(--muted)">
                    {e.payer} paid {rs(e.totalPaisa)}
                  </span>
                </span>
              </span>
              <span className="text-right">
                <span className="block text-[11px] text-(--muted)">
                  {e.yourShare.kind === "lent" ? "you lent" : "you owe"}
                </span>
                <span
                  style={serif}
                  className={`block font-semibold tabular-nums ${
                    e.yourShare.kind === "lent" ? "text-(--positive)" : "text-(--negative)"
                  }`}
                >
                  {rs(e.yourShare.paisa)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="mx-5 mt-6 flex items-center gap-3 rounded-[14px] border border-(--border) px-4 py-3.5">
        <span className="grid size-8 place-items-center rounded-full bg-(--positive) text-(--bg)">
          <CheckIcon />
        </span>
        <span className="flex-1">
          <span className="block font-medium">{sample.settledGroup.name}</span>
          <span className="block text-[13px] text-(--muted)">{sample.settledGroup.note}</span>
        </span>
        <span lang="ur" dir="rtl" className="text-lg text-(--muted)">
          حساب برابر
        </span>
      </section>

      <div className="sticky bottom-0 mt-6 bg-linear-to-t from-(--bg) from-60% to-transparent px-5 pt-6 pb-5">
        <button
          type="button"
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-(--primary) py-3.5 font-medium text-(--onPrimary)"
        >
          <PlusIcon size={20} />
          Add an expense
        </button>
      </div>
    </div>
  );
}

export default function DirectionA() {
  return (
    <div className={`${display.variable} ${body.variable} space-y-10`}>
      <MoodNote mood={mood} />
      <div className="mx-auto grid max-w-4xl justify-items-center gap-10 md:grid-cols-2">
        <PhoneFrame label="Light" palette={light}>
          <Screen id="a-light" />
        </PhoneFrame>
        <PhoneFrame
          label="Dark, designed rather than inverted: indigo night, cotton ink"
          palette={dark}
        >
          <Screen id="a-dark" />
        </PhoneFrame>
      </div>
    </div>
  );
}
