"use client";

import { m, useDragControls, type PanInfo } from "motion/react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { reducedFade, springs } from "@/design/motion";
import { usePrefersCalmMotion } from "@/design/reduced-motion";
import { cn } from "@/lib/cn";

export type SheetProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
};

// Pull the sheet down this far, or flick it this fast, and it dismisses.
const DISMISS_DISTANCE = 120; // px
const DISMISS_VELOCITY = 600; // px/s

/**
 * Bottom sheet on the native <dialog> element: focus trap, Esc, inert
 * background and focus return come from the browser.
 *
 * Motion explains where it came from: it rises from the bottom edge on the
 * "smooth" spring and returns there when dismissed. Drag the handle down to
 * dismiss. There's always a Close button too, because a drag gesture alone is
 * not accessible. Calm motion: it fades instead of travelling.
 */
export function Sheet({ open, onClose, title, children }: SheetProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const dragControls = useDragControls();
  const calm = usePrefersCalmMotion();
  // Opening: show the <dialog> at once, then `open` animates the panel in.
  // Closing: `open` animates the panel out, and the <dialog> closes only when
  // that animation completes (onAnimationComplete below).
  useEffect(() => {
    const dialog = ref.current;
    if (open && dialog && !dialog.open) dialog.showModal();
  }, [open]);

  function handleDragEnd(_: unknown, info: PanInfo) {
    if (info.offset.y > DISMISS_DISTANCE || info.velocity.y > DISMISS_VELOCITY) onClose();
  }

  const hidden = calm ? { opacity: 0, y: 0 } : { opacity: 1, y: "100%" };
  const visible = { opacity: 1, y: 0 };

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        // Esc: animate out first instead of vanishing instantly.
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className={cn(
        "fixed inset-x-0 top-auto bottom-0 m-0 max-h-full w-full max-w-full bg-transparent p-0 text-ink",
        "sm:right-auto sm:left-1/2 sm:w-[28rem] sm:-translate-x-1/2",
        "backdrop:bg-overlay backdrop:transition-opacity backdrop:duration-(--duration-base)",
        open ? "backdrop:opacity-100" : "backdrop:opacity-0",
      )}
    >
      <m.div
        initial={hidden}
        animate={open ? visible : hidden}
        transition={calm ? reducedFade : springs.smooth}
        onAnimationComplete={() => {
          if (!open) ref.current?.close();
        }}
        drag={calm ? false : "y"}
        dragControls={dragControls}
        dragListener={false}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.7 }}
        onDragEnd={handleDragEnd}
        className="flex max-h-[88dvh] flex-col rounded-t-sheet bg-surface pb-[max(1rem,env(safe-area-inset-bottom))] shadow-float"
      >
        <div
          onPointerDown={(event) => dragControls.start(event)}
          className="flex cursor-grab touch-none flex-col items-center px-5 pt-3 pb-2 active:cursor-grabbing"
        >
          <span className="h-1.5 w-10 rounded-full bg-border-strong" aria-hidden />
          <div className="mt-3 flex w-full items-center justify-between">
            <h2 id={titleId} className="text-lg font-semibold">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              className="rounded-full px-3 py-1.5 text-sm font-medium text-muted hover:bg-surface-sunken"
            >
              Close
            </button>
          </div>
        </div>
        <div className="overflow-y-auto overscroll-contain px-5 pt-1 pb-2">{children}</div>
      </m.div>
    </dialog>
  );
}
