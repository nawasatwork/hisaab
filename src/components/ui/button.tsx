"use client";

import type { ButtonHTMLAttributes, PointerEvent, ReactNode } from "react";
import { cn } from "@/lib/cn";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "md" | "lg" | "icon";

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: Size;
  /** Shows a busy state, blocks presses, and tells assistive tech via aria-busy. */
  loading?: boolean;
  /** A short vibration on press, on devices that support it (most Android). */
  haptic?: boolean;
  leadingIcon?: ReactNode;
};

const variants: Record<Variant, string> = {
  primary: "bg-primary text-on-primary hover:bg-primary-hover",
  secondary: "border border-border-strong bg-surface text-ink hover:bg-surface-sunken",
  ghost: "text-ink hover:bg-surface-sunken",
  danger: "bg-negative text-surface hover:opacity-90",
};

const sizes: Record<Size, string> = {
  md: "h-11 px-4 text-[15px]",
  lg: "h-13 px-6 text-base",
  icon: "size-11",
};

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  haptic = false,
  leadingIcon,
  className,
  children,
  disabled,
  onPointerDown,
  type = "button",
  ...rest
}: ButtonProps) {
  function handlePointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (haptic && !disabled && !loading) navigator.vibrate?.(8);
    onPointerDown?.(event);
  }

  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      onPointerDown={handlePointerDown}
      className={cn(
        "relative inline-flex items-center justify-center gap-2 rounded-control font-medium select-none",
        // Tap feedback is a CSS transform: no JavaScript, compositor-only.
        "transition-[transform,background-color,opacity] duration-(--duration-tap) ease-(--ease-glide) active:scale-[0.97]",
        "reduced:active:scale-100",
        "disabled:cursor-not-allowed disabled:opacity-50",
        variants[variant],
        sizes[size],
        className,
      )}
      {...rest}
    >
      <span className={cn("inline-flex items-center gap-2", loading && "invisible")}>
        {leadingIcon}
        {children}
      </span>
      {loading && (
        <span className="absolute inset-0 grid place-items-center" aria-hidden>
          <span className="flex gap-1">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="size-1.5 animate-pulse rounded-full bg-current reduced:animate-none"
                style={{ animationDelay: `${i * 150}ms` }}
              />
            ))}
          </span>
        </span>
      )}
    </button>
  );
}
