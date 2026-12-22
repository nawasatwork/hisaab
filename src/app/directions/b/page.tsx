import type { Metadata } from "next";
import { Bricolage_Grotesque, Figtree } from "next/font/google";
import { CheckIcon, ExpenseIcon, PlusIcon } from "../_shared/icons";
import { MoodNote, PhoneFrame, type Mood, type Palette } from "../_shared/frame";
import { digits, rs, sample } from "../_shared/sample";

export const metadata: Metadata = { title: "Direction B · Bazaar" };

const display = Bricolage_Grotesque({ subsets: ["latin"], variable: "--font-b-display" });
const body = Figtree({ subsets: ["latin"], variable: "--font-b-body" });

const light: Palette = {
  bg: "#FFF8EC",
  surface: "#FFFFFF",
  ink: "#1A1408",
  muted: "#6B6254",
  border: "#F0E4CC",
  primary: "#0A6B47",
  onPrimary: "#FFFFFF",
  marigold: "#F4B000",
  onMarigold: "#1A1408",
  coral: "#E8664A",
  teal: "#2B8C8C",
  positive: "#0A6B47",
  negative: "#C2410C",
  shadow: "#1A1408",
  hero: "#0A6B47",
  onHero: "#FFFFFF",
};

const dark: Palette = {
  bg: "#0B1A14",
  surface: "#12271E",
  ink: "#FFF4DC",
  muted: "#B7AE98",
  border: "#1F3B2F",
  primary: "#3DDC97",
  onPrimary: "#0B1A14",
  marigold: "#FFC233",
  onMarigold: "#1A1408",
  coral: "#FF8A6B",
  teal: "#5CC8C8",
  positive: "#3DDC97",
  negative: "#FF8A5B",
  shadow: "#000000",
  // A deep emerald hero in the dark: a bright mint slab would glare at night.
  hero: "#145A3E",
  onHero: "#FFF4DC",
};

const mood: Mood = {
  letter: "B",
  name: "Bazaar",
  tagline: "Loud colour, big numbers, a grin. Splitting the bill should feel like a night out.",
  tone: "Friendly, energetic, a bit cheeky. Makes a chore feel social. Strongest personality of the three.",
  type: "Bricolage Grotesque (chunky, characterful display, used for amounts) with Figtree (round, friendly body).",
  shape:
    "Big 24–28px corners, pills everywhere, 'sticker' buttons with a solid offset shadow that presses flat on tap.",
  touch:
    "Truck-art inspiration, restrained: a scalloped edge and a small painted flower; emerald and marigold.",
  motion:
    "Springy and tactile: buttons squash, cards pop in with a little overshoot, settling up throws confetti petals.",
  swatches: [
    { name: "Emerald", light: light.primary!, dark: dark.primary! },
    { name: "Marigold", light: light.marigold!, dark: dark.marigold! },
    { name: "Coral", light: light.coral!, dark: dark.coral! },
    { name: "Chai", light: light.bg!, dark: dark.bg! },
  ],
};

// Fills that carry dark text. Emerald is excluded: dark ink on light-theme emerald is only 2.8:1.
const avatarColours = ["--marigold", "--coral", "--teal"] as const;

/** Truck-art flower: five painted petals around a dot. */
function Flower({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      {[0, 72, 144, 216, 288].map((deg) => (
        <ellipse
          key={deg}
          cx="12"
          cy="6.5"
          rx="3.2"
          ry="4.8"
          transform={`rotate(${deg} 12 12)`}
          style={{ fill: "var(--coral)" }}
        />
      ))}
      <circle cx="12" cy="12" r="3" style={{ fill: "var(--marigold)" }} />
    </svg>
  );
}

/** Scalloped edge, like the trim on a painted truck. */
function Scallops({ id }: { id: string }) {
  return (
    <svg width="100%" height="12" aria-hidden className="block">
      <defs>
        <pattern id={id} width="16" height="12" patternUnits="userSpaceOnUse">
          <circle cx="8" cy="0" r="8" style={{ fill: "var(--hero)" }} />
          <circle cx="8" cy="9" r="1.6" style={{ fill: "var(--marigold)" }} />
        </pattern>
      </defs>
      <rect width="100%" height="12" fill={`url(#${id})`} />
    </svg>
  );
}

function Screen({ id }: { id: string }) {
  const chunky = { fontFamily: "var(--font-b-display)" };
  return (
    <div style={{ fontFamily: "var(--font-b-body)" }} className="text-[15px]">
      <header className="flex items-center justify-between px-5 pt-6 pb-4">
        <div className="flex items-center gap-2">
          <Flower />
          <h2 style={chunky} className="text-[32px] leading-none font-extrabold tracking-tight">
            {sample.group}
          </h2>
        </div>
        <span className="flex items-center gap-1 rounded-full bg-(--surface) px-3 py-1.5 text-[13px] font-semibold text-(--positive) shadow-[0_2px_0_var(--border)]">
          <CheckIcon size={14} />
          Synced
        </span>
      </header>

      <section className="mx-4">
        <div className="rounded-t-[28px] bg-(--hero) px-5 pt-5 pb-3 text-(--onHero)">
          <p className="font-semibold opacity-90">You&apos;re owed</p>
          <p style={chunky} className="flex items-start gap-1.5 tabular-nums">
            <span className="mt-2.5 rounded-full bg-(--onHero) px-2 py-0.5 text-sm font-bold text-(--hero)">
              Rs
            </span>
            <span className="text-[60px] leading-none font-extrabold tracking-tight">
              {digits(sample.owedToYouPaisa)}
            </span>
          </p>
          <button
            type="button"
            style={chunky}
            className="mt-4 mb-1 rounded-full bg-(--marigold) px-6 py-3 text-lg font-bold text-(--onMarigold) shadow-[0_4px_0_var(--shadow)]"
          >
            Settle up
          </button>
        </div>
        <Scallops id={`${id}-scallops`} />
      </section>

      <ul className="flex gap-2 overflow-x-auto px-4 pt-4 pb-1" aria-label="Balances">
        {sample.balances.map((b, i) => (
          <li
            key={b.name}
            className="flex shrink-0 items-center gap-2 rounded-full border-2 border-(--border) bg-(--surface) py-1 pr-3.5 pl-1"
          >
            <span
              style={{
                ...chunky,
                background: `var(${avatarColours[(i + 1) % avatarColours.length]})`,
              }}
              className="grid size-8 place-items-center rounded-full font-bold text-(--onMarigold)"
            >
              {b.name[0]}
            </span>
            <span className="font-semibold">{b.name}</span>
            <span
              className={`font-bold tabular-nums ${b.paisa ? "text-(--positive)" : "text-(--muted)"}`}
            >
              {b.paisa ? `+${digits(b.paisa)}` : "settled"}
            </span>
          </li>
        ))}
      </ul>

      <section className="px-4 pt-6">
        <h3 style={chunky} className="px-1 pb-3 text-xl font-bold">
          What&apos;s new
        </h3>
        <ul className="space-y-2.5">
          {sample.expenses.map((e, i) => (
            <li
              key={e.id}
              className="flex items-center gap-3 rounded-[20px] border-2 border-(--border) bg-(--surface) p-3"
            >
              <span
                style={{ background: `var(${avatarColours[i % avatarColours.length]})` }}
                className="grid size-11 shrink-0 place-items-center rounded-[14px] text-(--onMarigold)"
              >
                <ExpenseIcon name={e.icon} size={22} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-bold">{e.title}</span>
                <span className="block text-[13px] text-(--muted)">
                  {e.payer} paid · {e.when}
                </span>
              </span>
              <span className="text-right">
                <span style={chunky} className="block text-[17px] font-bold tabular-nums">
                  {rs(e.totalPaisa)}
                </span>
                <span
                  className={`block text-[12px] font-semibold ${
                    e.yourShare.kind === "lent" ? "text-(--positive)" : "text-(--negative)"
                  }`}
                >
                  {e.yourShare.kind === "lent" ? "you lent " : "you owe "}
                  {digits(e.yourShare.paisa)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="mx-4 mt-5 flex items-center gap-3 rounded-[20px] border-2 border-dashed border-(--marigold) px-4 py-3.5">
        <Flower size={26} />
        <span className="flex-1">
          <span style={chunky} className="block font-bold">
            {sample.settledGroup.name}
          </span>
          <span className="block text-[13px] text-(--muted)">
            All settled. Nobody owes anybody.
          </span>
        </span>
      </section>

      <div className="sticky bottom-0 flex justify-end px-5 pt-4 pb-5">
        <button
          type="button"
          aria-label="Add an expense"
          className="grid size-16 place-items-center rounded-full bg-(--marigold) text-(--onMarigold) shadow-[0_5px_0_var(--shadow)]"
        >
          <PlusIcon size={28} />
        </button>
      </div>
    </div>
  );
}

export default function DirectionB() {
  return (
    <div className={`${display.variable} ${body.variable} space-y-10`}>
      <MoodNote mood={mood} />
      <div className="mx-auto grid max-w-4xl justify-items-center gap-10 md:grid-cols-2">
        <PhoneFrame label="Light" palette={light}>
          <Screen id="b-light" />
        </PhoneFrame>
        <PhoneFrame
          label="Dark, designed rather than inverted: night bazaar, lit stalls"
          palette={dark}
        >
          <Screen id="b-dark" />
        </PhoneFrame>
      </div>
    </div>
  );
}
