"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { saveName } from "@/server/actions";

export function NameForm({ next, defaultName }: { next: string; defaultName: string }) {
  const [state, action, pending] = useActionState(saveName, null);
  const error = state && !state.ok ? state.error : undefined;
  return (
    <form action={action} className="mt-6 space-y-4">
      <input type="hidden" name="next" value={next} />
      <Input
        label="Your name"
        name="name"
        autoComplete="name"
        defaultValue={defaultName}
        maxLength={40}
        required
        {...(error ? { error } : {})}
      />
      <Button type="submit" size="lg" className="w-full" loading={pending}>
        Continue
      </Button>
    </form>
  );
}
