"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { PlusIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Sheet } from "@/components/ui/sheet";
import { createGroup } from "@/server/actions";

export function CreateGroupButton({ label = "New group" }: { label?: string }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(createGroup, null);
  const error = state && !state.ok ? state.error : undefined;
  return (
    <>
      <Button leadingIcon={<PlusIcon size={18} />} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Sheet open={open} onClose={() => setOpen(false)} title="New group">
        <form action={action} className="space-y-4">
          <Input
            label="Group name"
            name="name"
            placeholder="Flat 4B, Hunza trip…"
            maxLength={60}
            required
            autoComplete="off"
            {...(error ? { error } : {})}
          />
          <p className="text-sm text-muted">You&apos;ll be its admin. Invite people next.</p>
          <Button type="submit" size="lg" className="w-full" loading={pending}>
            Create group
          </Button>
        </form>
      </Sheet>
    </>
  );
}
