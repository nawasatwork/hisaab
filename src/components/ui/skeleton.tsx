import { cn } from "@/lib/cn";

/**
 * Placeholder in the shape of the content that's coming. Hisaab uses these
 * instead of spinners, so the layout doesn't jump when data arrives.
 *
 * The shimmer is a translateX on a pseudo-element: transform only, so it runs
 * on the compositor. Calm motion: a still placeholder.
 * Put aria-busy="true" on the region being loaded; skeletons themselves are
 * hidden from assistive tech.
 */
export function Skeleton({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative block overflow-hidden rounded-md bg-surface-sunken",
        "after:absolute after:inset-0 after:-translate-x-full after:animate-shimmer",
        "after:bg-linear-to-r after:from-transparent after:via-surface/60 after:to-transparent",
        "reduced:after:hidden",
        className,
      )}
    />
  );
}

/** A list-row-shaped skeleton: avatar, two lines, trailing amount. */
export function RowSkeleton() {
  return (
    <div className="flex items-center gap-3 px-4 py-3.5" aria-hidden>
      <Skeleton className="size-10 rounded-xl" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-3.5 w-2/5" />
        <Skeleton className="h-3 w-3/5" />
      </div>
      <Skeleton className="h-4 w-14" />
    </div>
  );
}
