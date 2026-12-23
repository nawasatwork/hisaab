"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { redeemInvite, type ActionResult } from "@/server/actions";

export function JoinButton({ token }: { token: string }) {
  const [state, action, pending] = useActionState<ActionResult | null>(
    () => redeemInvite(token),
    null,
  );
  return (
    <form action={action}>
      <Button type="submit" size="lg" className="w-full" loading={pending}>
        Join group
      </Button>
      {state && !state.ok && (
        <p role="alert" className="mt-3 text-sm text-negative">
          {state.error}
        </p>
      )}
    </form>
  );
}
