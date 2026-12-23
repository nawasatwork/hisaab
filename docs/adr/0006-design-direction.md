# ADR 0006: Design direction: "Jaali"

- Status: Accepted (chosen by tech lead, 2026-12-23)
- Date: 2026-12-23
- Reference renders: [light](../design/direction-c-light.png), [dark](../design/direction-c-dark.png)

## Context

Beauty and motion are features of Hisaab, not decoration. The brief asked for a warm, distinctive look with subtle Pakistani-inspired touches that stay tasteful, not kitsch, and for light and dark themes that are each designed rather than inverted. Three directions were rendered as real pages from the same screen and the same data. All six palettes (three directions, light and dark) were checked numerically against WCAG AA before review.

## Options

|     | Direction  | Character                                                                                                     |
| --- | ---------- | ------------------------------------------------------------------------------------------------------------- |
| A   | **Ajrak**  | A block-printed family ledger: Fraunces serif amounts, indigo and madder, ledger rules. Warm and trustworthy. |
| B   | **Bazaar** | Loud and playful: chunky Bricolage numbers, emerald and marigold, sticker buttons, truck-art accents.         |
| C   | **Jaali**  | Calm and precise: Geist with mono amounts, mehndi green and henna, a carved-lattice texture, Urdu numerals.   |

## Decision

**C · Jaali.**

- **Tone:** composed and clear. Money should never feel stressful, so the numbers do the talking.
- **Type:** Geist for text; Geist Mono for amounts, so digits line up like a bank statement. Urdu (Eastern Arabic) numerals are offered as a secondary reading.
- **Colour:** stone neutrals, mehndi green as primary, henna as the single accent; green for "owed to you", muted red for "you owe". The dark theme is lamplit stone with soft mint, designed separately rather than inverted.
- **Shape:** generous 20px card corners, 14px controls, hairline borders, soft layered shadows, lots of air.
- **Pakistani touch:** a jaali lattice (as on Mughal-era carved screens) embossed faintly behind key surfaces; Urdu numerals.
- **Motion personality:** smooth and physical. Critically damped springs (no overshoot), content glides, numbers tick.

## Consequences

- Monospaced amounts make columns align, which suits ledgers and history views. Mono is wider, so very large amounts need a size step-down rule.
- The Urdu numeral font must not weigh down the first load. It's loaded as a separate face that the browser fetches only when Arabic-script glyphs actually render (font `unicode-range`), and it is never preloaded.
- "No overshoot" is a constraint on the motion tokens: every named spring is critically damped or overdamped.
- The direction pages (`/directions/*`) are removed in Phase B. The reference renders above preserve the decision.
