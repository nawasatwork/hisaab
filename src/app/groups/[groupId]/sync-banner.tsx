"use client";

import { usePathname, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ClockIcon, OfflineIcon } from "@/components/ui/icons";
import type { EngineStatus } from "@/sync/engine";

/**
 * One line about the connection, only when it matters (ADR 0012). Polite:
 * it's announced, but never interrupts.
 */
export function SyncBanner({ status, waiting }: { status: EngineStatus; waiting: number }) {
  const router = useRouter();
  const pathname = usePathname();
  const changes = `${waiting} ${waiting === 1 ? "change" : "changes"}`;
  let icon = <OfflineIcon size={18} />;
  let text: string | null = null;
  let action: { label: string; onClick: () => void } | null = null;

  if (status.blocked === "update") {
    text = "A newer version of Hisaab is ready. Reload to keep your changes syncing.";
    action = { label: "Reload", onClick: () => window.location.reload() };
  } else if (status.blocked === "signed-out") {
    text = waiting
      ? `You've been signed out. Sign in again to send your ${changes}.`
      : "You've been signed out. Sign in again to keep this group up to date.";
    action = {
      label: "Sign in",
      onClick: () => router.push(`/sign-in?next=${encodeURIComponent(pathname)}`),
    };
  } else if (!status.online) {
    text = waiting
      ? `You're offline. ${changes} saved on this phone will be sent when you're back.`
      : "You're offline. You can keep adding expenses: they're saved on this phone and sent when you're back.";
  } else if (!status.reachable && waiting) {
    icon = <ClockIcon size={18} />;
    text = `Can't reach Hisaab right now. Your ${changes} will be sent automatically.`;
  }

  return (
    <div role="status" aria-live="polite">
      {text && (
        <div className="mb-4 flex items-center gap-3 rounded-card bg-surface-sunken px-4 py-3 text-sm">
          <span className="shrink-0 text-muted">{icon}</span>
          <span className="min-w-0 flex-1">{text}</span>
          {action && (
            <Button variant="secondary" onClick={action.onClick}>
              {action.label}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
