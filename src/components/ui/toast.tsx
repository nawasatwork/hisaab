"use client";

import { AnimatePresence, m } from "motion/react";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { reducedFade, springs } from "@/design/motion";
import { usePrefersCalmMotion } from "@/design/reduced-motion";
import { cn } from "@/lib/cn";

export type ToastInput = {
  message: string;
  tone?: "neutral" | "positive" | "negative";
  action?: { label: string; onAction: () => void };
  /** Milliseconds before it leaves on its own. */
  duration?: number;
};

type Toast = ToastInput & { id: number };

const ToastContext = createContext<((toast: ToastInput) => void) | null>(null);

/** Show a brief message: `const toast = useToast(); toast({ message: "Saved" })`. */
export function useToast() {
  const show = useContext(ToastContext);
  if (!show) throw new Error("useToast must be used inside <ToastProvider>");
  return show;
}

/**
 * Toasts are announced politely by screen readers (role="status"): the live
 * region is always in the DOM, so announcements aren't missed. They rise from
 * the bottom edge, where the thumb is, and leave the same way.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);
  const calm = usePrefersCalmMotion();

  const dismiss = useCallback((id: number) => {
    setToasts((all) => all.filter((t) => t.id !== id));
  }, []);

  const show = useCallback(
    (input: ToastInput) => {
      const id = nextId.current++;
      setToasts((all) => [...all.slice(-2), { ...input, id }]); // at most 3 on screen
      setTimeout(() => dismiss(id), input.duration ?? 4500);
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-center gap-2 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
      >
        <AnimatePresence initial={false}>
          {toasts.map((toast) => (
            <m.div
              key={toast.id}
              layout={!calm}
              initial={calm ? { opacity: 0 } : { opacity: 0, y: 24, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={calm ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.98 }}
              transition={calm ? reducedFade : springs.smooth}
              className={cn(
                "pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-control px-4 py-3 shadow-float",
                "bg-ink text-bg",
              )}
            >
              {toast.tone && toast.tone !== "neutral" && (
                <span
                  aria-hidden
                  className={cn(
                    "size-2 shrink-0 rounded-full",
                    toast.tone === "positive" ? "bg-positive" : "bg-negative",
                  )}
                />
              )}
              <span className="flex-1 text-[15px]">{toast.message}</span>
              {toast.action && (
                <button
                  type="button"
                  onClick={() => {
                    toast.action!.onAction();
                    dismiss(toast.id);
                  }}
                  className="rounded-md px-2 py-1 text-[15px] font-semibold underline-offset-2 hover:underline"
                >
                  {toast.action.label}
                </button>
              )}
            </m.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}
