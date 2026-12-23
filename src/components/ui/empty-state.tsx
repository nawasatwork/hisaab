import type { ReactNode } from "react";
import { Jaali } from "./jaali";

export type EmptyStateProps = {
  title: string;
  body?: string;
  action?: ReactNode;
  /** Optional custom art; defaults to a lattice medallion. */
  art?: ReactNode;
};

/**
 * Empty screens are an invitation, not an error: say what will be here and
 * offer the one action that fills it.
 */
export function EmptyState({ title, body, action, art }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      <div
        aria-hidden
        className="relative mb-5 size-24 overflow-hidden rounded-full bg-primary-soft"
      >
        {art ?? <Jaali opacity={0.35} cell={24} />}
      </div>
      <h3 className="text-lg font-semibold">{title}</h3>
      {body && <p className="mt-1.5 max-w-xs text-[15px] text-muted">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
