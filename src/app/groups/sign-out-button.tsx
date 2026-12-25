"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { signOut } from "@/server/actions";
import { unsentOnDevice, wipeDevice } from "@/sync/client";

/**
 * Sign out, and leave nothing of yours on this device (ADR 0012): phones
 * get shared. If some changes haven't reached the server yet, say so first,
 * because signing out deletes them.
 */
export function SignOutButton() {
  const [unsent, setUnsent] = useState(0);
  const [pending, startTransition] = useTransition();

  const leave = () =>
    startTransition(async () => {
      await wipeDevice();
      await signOut();
    });

  return (
    <>
      <button
        type="button"
        disabled={pending}
        onClick={async () => {
          const count = await unsentOnDevice().catch(() => 0);
          if (count > 0) setUnsent(count);
          else leave();
        }}
        className="min-h-11 w-full rounded-control px-3 text-left text-[15px] hover:bg-surface-sunken"
      >
        Sign out
      </button>
      <Dialog
        open={unsent > 0}
        onClose={() => setUnsent(0)}
        title="Sign out anyway?"
        description={`${unsent} ${unsent === 1 ? "change hasn't" : "changes haven't"} been sent yet. Signing out deletes ${unsent === 1 ? "it" : "them"} from this phone. Wait until you're online to keep ${unsent === 1 ? "it" : "them"}.`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setUnsent(0)}>
              Stay signed in
            </Button>
            <Button variant="danger" loading={pending} onClick={leave}>
              Sign out
            </Button>
          </>
        }
      />
    </>
  );
}
