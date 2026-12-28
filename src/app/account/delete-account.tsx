"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { DELETE_CONFIRMATION } from "@/lib/account";
import { deleteAccount } from "@/server/account-actions";
import { unsentOnDevice, wipeDevice } from "@/sync/client";

type Unsettled = { name: string; text: string };

/**
 * Delete, after saying plainly what happens (ADR 0014): unsettled balances
 * and unsent changes are shown first, and the person types a word to
 * confirm. The phone's copy is wiped only after the server has deleted the
 * account, so a failure loses nothing.
 */
export function DeleteAccount({ email, unsettled }: { email: string; unsettled: Unsettled[] }) {
  const [open, setOpen] = useState(false);
  const [unsent, setUnsent] = useState(0);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const confirm = () =>
    startTransition(async () => {
      setError(null);
      const result = await deleteAccount(typed);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      await wipeDevice().catch(() => {});
      // A full page load on purpose: nothing of the deleted account stays in memory.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/");
    });

  return (
    <>
      <Button
        variant="danger"
        className="mt-4"
        onClick={async () => {
          setUnsent(await unsentOnDevice().catch(() => 0));
          setTyped("");
          setError(null);
          setOpen(true);
        }}
      >
        Delete account
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Delete your account?"
        description={`This deletes ${email} from Hisaab. It can't be undone.`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Keep my account
            </Button>
            <Button
              variant="danger"
              loading={pending}
              disabled={typed.trim().toLowerCase() !== DELETE_CONFIRMATION}
              onClick={confirm}
            >
              Delete for good
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-[15px]">
          {unsettled.length > 0 && (
            <div role="note" className="rounded-control bg-surface-sunken p-3">
              <p className="font-medium">Not settled yet</p>
              <ul className="mt-1 list-disc pl-5 text-muted">
                {unsettled.map((u) => (
                  <li key={u.name}>
                    {u.name}: {u.text}
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-muted">These stay in the groups as “Former member”.</p>
            </div>
          )}
          {unsent > 0 && (
            <p role="note" className="rounded-control bg-surface-sunken p-3">
              {unsent}{" "}
              {unsent === 1 ? "change on this phone hasn't" : "changes on this phone haven't"} been
              sent yet and will be lost.
            </p>
          )}
          <p className="text-muted">
            Where you&apos;re the only admin, the member who joined earliest becomes admin.
          </p>
          <Input
            label={`Type “${DELETE_CONFIRMATION}” to confirm`}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            {...(error ? { error } : {})}
          />
        </div>
      </Dialog>
    </>
  );
}
