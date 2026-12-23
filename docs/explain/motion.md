# Motion and the design system

Milestone M1. Decision record: [ADR 0006](../adr/0006-design-direction.md). Live reference: `/design`.

## 1. In plain words

Hisaab's look ("Jaali") is a small set of **tokens**: colours, radii, shadows, type sizes and motion curves. Components use only these tokens, so changing the theme means changing one CSS block.

- **Colour** lives in `src/app/globals.css`: one block for light, one for dark. Tailwind reads it through `@theme inline`, so `bg-surface` means `var(--surface)` and switches theme with no extra classes.
- **Theme** is decided before the first paint. A tiny inline script in `<head>` reads the saved choice (or the OS setting) and sets `<html data-theme>`. The page never flashes the wrong theme.
- **Motion** uses three named springs (`snappy`, `smooth`, `gentle`) in `src/design/motion.ts`. All three are critically damped or overdamped: they settle without overshooting. Things glide to a stop; nothing bounces.
- **Reduced motion means calmer, not none.** If the OS asks for less motion, or the `/design` toggle forces it, travel becomes a short fade, rolling digits change in place, and the tap scale is switched off. State changes still get feedback, because no feedback at all is disorienting too.
- **Money** always goes through `formatMoney` and `<Amount>`. The input is integer paisa, the output uses mono digits and a true minus sign. Screen readers get one plain string ("−Rs 12,345.50"), never the animated digit strips.

## 2. Whiteboard version

```
           globals.css                                motion.ts
  :root { --surface … }   [data-theme=dark] { … }    springs { snappy, smooth, gentle }  (ζ ≥ 1)
             │                        │                        │
             └──── @theme inline ─────┘                        │
                       │                                       │
              Tailwind classes                     Motion (LazyMotion, async domMax)
              bg-surface, text-ink                  m.div transition={springs.smooth}
                       │                                       │
                       └──────────── components ───────────────┘
                                         │
   reduced motion:  OS media query ──┐   ├─ CSS:  `reduced:` variant (media OR html[data-motion])
                    /design toggle ──┴──►├─ JS:   usePrefersCalmMotion() → reducedFade
                                         └─ Motion: MotionConfig reducedMotion="always"|"user"

   first paint:  <head> script → localStorage / matchMedia → <html data-theme>  (before CSS applies)
```

How the reduced-motion signal stays consistent: the forced toggle writes `data-motion="reduced"` on `<html>`, so CSS sees it. It also updates a small store, so JavaScript-driven animation sees it too. Both read the same two inputs: the OS setting and the override.

## 3. Invariants and the tests that prove them

| Invariant                                                                    | Proof                                                                                    |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Every text/background pair meets WCAG AA (4.5:1); control edges meet 3:1     | `src/design/contrast.test.ts` parses `globals.css` for both themes and checks every pair |
| No spring overshoots (damping ratio ζ ≥ 1)                                   | `src/design/motion.test.ts`                                                              |
| Money formatting is exact for any safe integer of paisa and rejects the rest | `src/domain/money.test.ts`                                                               |
| Screen readers hear an amount once, as plain text                            | `src/components/ui/components.test.tsx` (Amount)                                         |
| Inputs are labelled; errors and hints are tied to the field                  | `components.test.tsx` (Input)                                                            |
| `/design` has no axe WCAG 2.2 AA violations, in light and dark               | `tests/e2e/design.spec.ts`                                                               |
| A saved theme is applied before `<body>` exists (no flash)                   | `design.spec.ts`: an init script records `data-theme` the moment `<body>` appears        |
| Dialog: focus stays out of the page behind it, Esc closes, focus returns     | `design.spec.ts`                                                                         |
| Swipe actions are reachable by keyboard: row → actions in tab order          | `design.spec.ts` (Tab, Tab, Enter deletes, and Undo restores the row)                    |
| Performance and accessibility budgets hold on `/` and `/design`              | Lighthouse CI (`lighthouserc.json`): fails below 90                                      |

## 4. Trade-offs and what was deliberately not done

- **Native `<dialog>` instead of a headless UI library.** The browser gives us the focus trap, Esc handling, the top layer and an inert background for free, with zero JavaScript to ship. The cost: animating the exit needs care. The sheet animates out first and closes the dialog when the animation finishes.
- **Motion with `LazyMotion` and async `domMax`.** Animation code loads after the first paint, so it never blocks it. Strict mode stops anyone importing the heavy `motion.div` by accident. Simple feedback (tap scale, the digit roll, the skeleton shimmer) is plain CSS on `transform` and `opacity`: it runs on the compositor and needs no JavaScript at all.
- **Critically damped springs only.** Bouncy springs feel playful, but a money app should feel calm and exact. We lose some "delight", and gain motion that never looks unsure where it is landing.
- **Rolling digits with CSS, not a spring per digit.** Each digit is a 0–9 strip moved with `translateY`. It's cheap and runs on the compositor. It doesn't model a "spin past 9", and that was deliberate.
- **One theme attribute, not a duplicated `prefers-color-scheme` block.** The head script resolves "system" itself. This keeps a single dark block in the CSS. The cost: the page depends on a 234-byte inline script. With JavaScript off, users get the light theme.
- **Not done:** Urdu UI text and right-to-left layout (only Urdu numerals for now); a high-contrast theme; container-query layouts. Revisit if real users ask.

## 5. Interview questions

**Q1. How do you prevent a flash of the wrong theme with server rendering?**
The server can't know the user's choice, so an inline script in `<head>` runs before the body is parsed. It reads localStorage (or `matchMedia`) and sets `data-theme` on `<html>`. React would then see an attribute it didn't render, so `<html>` has `suppressHydrationWarning`, scoped to that one element. An e2e test records the attribute at the moment `<body>` appears and checks it.

**Q2. What does "reduced motion" mean in your app, concretely?**
Travel is removed but feedback stays. Sheets and dialogs fade instead of sliding. Rows open with a 120 ms tween instead of a spring. Digits change in place. Shimmer and pulse animations stop. WCAG 2.3.3 asks us to avoid motion that isn't essential, not to remove all feedback.

**Q3. Why critically damped springs rather than duration-based easing?**
Springs keep their velocity when they're interrupted. If a sheet is dragged or reversed halfway, the motion continues smoothly from where it is, while a fixed-duration tween would restart. Critically damped (ζ = 1) is the fastest a spring can settle without overshooting, so it's both quick and calm. A unit test checks ζ for every token.

**Q4. How do you know your colours are accessible in both themes?**
A unit test parses the real CSS file, not a copy, and checks every text pair at 4.5:1 and every control edge at 3:1 in both themes. It caught a real failure: the first light "positive" green measured 4.19:1 on the sunken surface. CI blocks a merge on it, and axe scans the rendered page in both themes as a second line of defence.

**Q5. Why native `<dialog>`? What did you have to work around?**
`showModal()` gives the top layer, focus trapping, Esc and an inert background, all for free and correct. The gaps: exit animations (the dialog disappears from the top layer the moment it closes) and backdrop clicks. The dialog animates both ways with CSS `@starting-style` and `transition-behavior: allow-discrete`. The sheet animates its panel with Motion and calls `close()` when the exit animation completes. A backdrop click is detected as a click whose target is the `<dialog>` itself.

**Q6. How do you make swipe-to-delete accessible?**
Swiping is a shortcut, never the only way. The actions are real buttons placed right after the row in the DOM, so Tab moves from the row to its actions, and focusing an action slides the row open. Esc closes it. Delete shows a toast with Undo, so a slip is recoverable. Early on the actions came _before_ the row in the DOM, which made the tab order wrong. The e2e test caught it.

**Q7. How does a screen reader hear an animated number?**
The visual digits are `aria-hidden`. A visually hidden span carries the plain formatted string. Only amounts that change while the user is watching (the balance) are `aria-live="polite"`, so a list of 50 rows doesn't produce 50 announcements.

**Q8. What does motion cost in bundle size and how do you contain it?**
`LazyMotion` with the async `domMax` feature bundle keeps animation code off the critical path, and strict mode forbids the full `motion.div`. Lighthouse scores `/design`, the page with every component on it, at 100 for performance on a simulated mobile profile (median of 3 local runs; LCP ~0.76 s, TBT under 100 ms, CLS 0.01).

**Q9. Why integer paisa and a custom formatter rather than `Intl.NumberFormat` currency style?**
Floats can't represent 0.10 exactly, so money is integer paisa end to end. `Intl` with `en-PK` grouping is still used for the digits. The wrapper adds the decisions `Intl` makes inconsistently across browsers: "Rs" placement, a true minus sign (U+2212), and hiding ".00" when there are no paisa. It also refuses non-safe integers instead of rounding silently.

**Q10. What would you change for a right-to-left Urdu interface?**
Swap physical properties for logical ones (`ps-`/`pe-` instead of `pl-`/`pr-`, which Tailwind supports), mirror the swipe direction and the icons that point somewhere, and set `dir="rtl"` from the locale. The token system wouldn't change. Numerals already switch to Urdu digits through `formatMoney({ numerals: "arabext" })`.
