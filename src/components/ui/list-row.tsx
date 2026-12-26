"use client";

import { m, type PanInfo } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { springs } from "@/design/motion";
import { usePrefersCalmMotion } from "@/design/reduced-motion";
import { cn } from "@/lib/cn";

export type RowAction = {
  label: string;
  icon?: ReactNode;
  tone?: "neutral" | "danger";
  onAction: () => void;
};

export type ListRowProps = {
  title: ReactNode;
  subtitle?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  onSelect?: () => void;
  /** Revealed by swiping the row left, or by focusing them with the keyboard. */
  actions?: RowAction[];
  /**
   * The row is new since the list first appeared (say, someone else just
   * added it): it slides and fades in once. Calm motion shows it at once.
   */
  enter?: boolean;
};

const ACTION_WIDTH = 76; // px per action

/**
 * A list row with optional swipe actions.
 *
 * Accessibility: swiping is a shortcut, never the only way. The action
 * buttons are real buttons in the tab order, right after the row. When one
 * gets keyboard focus the row slides open to show it, and Esc closes it.
 */
export function ListRow({
  title,
  subtitle,
  leading,
  trailing,
  onSelect,
  actions,
  enter = false,
}: ListRowProps) {
  const [revealed, setRevealed] = useState(false);
  const calm = usePrefersCalmMotion();
  const width = (actions?.length ?? 0) * ACTION_WIDTH;
  // Decided once, at mount: switching between a plain and an animated
  // element later would remount the row mid-animation.
  const [slidesIn] = useState(enter);
  const swipes = width > 0;
  // Swiping is switched on as the row nears the screen: setting up drag
  // measures layout, which on a slow phone costs real time per row, and a
  // row far down the page can't be swiped yet anyway (ADR 0013).
  const itemRef = useRef<HTMLLIElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const node = itemRef.current;
    if (!swipes || near || !node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true);
      },
      { rootMargin: "100% 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [swipes, near]);

  function handleDragEnd(_: unknown, info: PanInfo) {
    const flungLeft = info.velocity.x < -400;
    const pastHalfway = info.offset.x < -width / 2;
    setRevealed(flungLeft || (pastHalfway && info.velocity.x <= 400));
  }

  const content = (
    <>
      {leading && <span className="shrink-0">{leading}</span>}
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate font-medium">{title}</span>
        {subtitle && <span className="block truncate text-[13px] text-muted">{subtitle}</span>}
      </span>
      {trailing && <span className="shrink-0 text-right">{trailing}</span>}
    </>
  );

  const body = onSelect ? (
    <button
      type="button"
      onClick={() => (revealed ? setRevealed(false) : onSelect())}
      className="flex w-full items-center gap-3 px-4 py-3.5 hover:bg-surface-sunken/60"
    >
      {content}
    </button>
  ) : (
    <div className="flex items-center gap-3 px-4 py-3.5">{content}</div>
  );

  // Animation components only where something moves: a long list of plain
  // rows starts up much faster on a slow phone (ADR 0013).
  const Item = slidesIn ? m.li : "li";
  const itemMotion = slidesIn
    ? {
        initial: calm ? false : { opacity: 0, y: -12 },
        animate: { opacity: 1, y: 0 },
        transition: springs.smooth,
      }
    : {};

  return (
    <Item
      ref={itemRef}
      className="relative isolate overflow-hidden bg-surface"
      {...itemMotion}
      onKeyDown={(event) => {
        if (event.key === "Escape" && revealed) setRevealed(false);
      }}
    >
      {swipes ? (
        <m.div
          className="relative z-10 bg-surface"
          animate={{ x: revealed ? -width : 0 }}
          transition={calm ? { type: "tween", duration: 0.12 } : springs.snappy}
          drag={near ? "x" : false}
          dragConstraints={{ left: -width, right: 0 }}
          dragElastic={0.08}
          dragDirectionLock
          onDragEnd={handleDragEnd}
        >
          {body}
        </m.div>
      ) : (
        <div className="relative z-10 bg-surface">{body}</div>
      )}

      {/* After the row in the DOM, so Tab goes row → its actions; painted behind it (z-10 above). */}
      {actions && actions.length > 0 && (
        <div
          className="absolute inset-y-0 right-0 flex"
          style={{ width }}
          onFocus={() => setRevealed(true)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setRevealed(false);
          }}
        >
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              onClick={() => {
                setRevealed(false);
                action.onAction();
              }}
              className={cn(
                "flex flex-1 flex-col items-center justify-center gap-1 text-[13px] font-medium",
                action.tone === "danger"
                  ? "bg-negative text-surface"
                  : "bg-primary-soft text-primary",
              )}
            >
              {action.icon}
              {action.label}
            </button>
          ))}
        </div>
      )}
    </Item>
  );
}
