"use client";

import { useId, type InputHTMLAttributes, type ReactNode, type Ref } from "react";
import { cn } from "@/lib/cn";

export type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "id"> & {
  label: string;
  /** Helper text below the field. */
  hint?: string;
  /** Error message. Marks the field invalid and is announced with it. */
  error?: string;
  /** Fixed text before the value, e.g. "Rs". */
  prefix?: ReactNode;
  ref?: Ref<HTMLInputElement>;
};

/**
 * A labelled text field. The label is always visible (placeholders are not
 * labels), and hint and error text are tied to the input with
 * aria-describedby, so screen readers read them with the field.
 */
export function Input({ label, hint, error, prefix, className, ...rest }: InputProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      <div
        className={cn(
          "flex h-12 items-center gap-2 rounded-control border bg-surface px-3.5",
          "transition-colors duration-(--duration-tap) focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-primary",
          error ? "border-negative" : "border-border-strong",
        )}
      >
        {prefix && <span className="text-muted">{prefix}</span>}
        <input
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className="h-full min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted"
          {...rest}
        />
      </div>
      {error && (
        <p id={errorId} className="text-sm text-negative">
          {error}
        </p>
      )}
      {hint && (
        <p id={hintId} className="text-sm text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}
