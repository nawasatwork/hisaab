"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { cn } from "@/lib/cn";

export type DialogProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children?: ReactNode;
  /** Action buttons, laid out at the bottom. */
  footer?: ReactNode;
};

/**
 * Centered modal on the native <dialog> element (decided in M1). The browser
 * supplies the hard accessibility parts: focus moves inside and is trapped,
 * Esc closes, the rest of the page is inert, and focus returns to the
 * trigger on close.
 *
 * Animation is pure CSS: @starting-style animates the open state in and
 * transition-behavior: allow-discrete animates it out. No JavaScript. Older
 * browsers simply open without animating.
 */
export function Dialog({ open, onClose, title, description, children, footer }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      // Fires for Esc and for dialog.close(); keeps React state in step.
      onClose={onClose}
      // A click on the dialog element itself (not its content) is the backdrop.
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className={cn(
        "m-auto w-[min(100%-2rem,26rem)] rounded-card bg-surface p-0 text-ink shadow-float",
        "backdrop:bg-overlay",
        // Closed state → open state, animated in both directions.
        "translate-y-2 scale-[0.97] opacity-0 open:translate-y-0 open:scale-100 open:opacity-100",
        "starting:open:translate-y-2 starting:open:scale-[0.97] starting:open:opacity-0",
        "transition-[opacity,transform,overlay,display] transition-discrete duration-(--duration-base) ease-(--ease-glide)",
        "backdrop:opacity-0 open:backdrop:opacity-100 starting:open:backdrop:opacity-0",
        "backdrop:transition-[opacity,overlay,display] backdrop:transition-discrete backdrop:duration-(--duration-base)",
        // Calm variant: fade only, nothing travels.
        "reduced:translate-y-0 reduced:scale-100 reduced:starting:open:translate-y-0 reduced:starting:open:scale-100",
      )}
    >
      <div className="p-6">
        <h2 id={titleId} className="text-lg font-semibold">
          {title}
        </h2>
        {description && (
          <p id={descriptionId} className="mt-1.5 text-[15px] text-muted">
            {description}
          </p>
        )}
        {children && <div className="mt-4">{children}</div>}
        {footer && <div className="mt-6 flex justify-end gap-2">{footer}</div>}
      </div>
    </dialog>
  );
}
