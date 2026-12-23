"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import type { Member } from "@/server/groups";
import { createInvite } from "@/server/actions";
import { cn } from "@/lib/cn";

const DURATIONS = [
  { value: "day", label: "1 day" },
  { value: "week", label: "7 days" },
  { value: "month", label: "30 days" },
] as const;
const USES = [1, 5, 20] as const;

type Duration = (typeof DURATIONS)[number]["value"];

/**
 * Make an invite link, then share it. The link is shown once: the server
 * keeps only a hash of its token, so a lost link is replaced, not recovered.
 */
export function InviteSheet({
  open,
  onClose,
  groupId,
  groupName,
  target,
}: {
  open: boolean;
  onClose: () => void;
  groupId: string;
  groupName: string;
  target?: Member;
}) {
  const toast = useToast();
  const [duration, setDuration] = useState<Duration>("week");
  const [uses, setUses] = useState<number>(5);
  const [url, setUrl] = useState<string>();
  const [pending, startTransition] = useTransition();

  function reset() {
    setUrl(undefined);
    onClose();
  }

  function create() {
    startTransition(async () => {
      const result = await createInvite(groupId, {
        duration,
        maxUses: target ? 1 : uses,
        ...(target ? { targetMemberId: target.id } : {}),
      });
      if (result.ok) setUrl(result.data.url);
      else toast({ message: result.error, tone: "negative" });
    });
  }

  const message = target
    ? `${target.displayName}, join "${groupName}" on Hisaab to see what we've split: ${url}`
    : `Join "${groupName}" on Hisaab to split expenses with us: ${url}`;

  async function share() {
    if (!url) return;
    if (navigator.share) {
      await navigator.share({ title: `Join ${groupName}`, text: message }).catch(() => {});
    } else {
      await copy();
    }
  }

  async function copy() {
    if (!url) return;
    await navigator.clipboard.writeText(url);
    toast({ message: "Link copied", tone: "positive" });
  }

  return (
    <Sheet
      open={open}
      onClose={reset}
      title={target ? `Invite ${target.displayName}` : "Invite people"}
    >
      {url ? (
        <div className="space-y-4">
          <p className="text-[15px]">
            Send this link. {target ? "It works once, for them." : "Anyone with it can join."}
          </p>
          <p className="rounded-control bg-surface-sunken px-3.5 py-3 font-mono text-[13px] break-all">
            {url}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Button onClick={share}>Share</Button>
            <Button variant="secondary" onClick={copy}>
              Copy link
            </Button>
          </div>
          <a
            href={`https://wa.me/?text=${encodeURIComponent(message)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex h-11 items-center justify-center rounded-control border border-border-strong text-[15px] font-medium hover:bg-surface-sunken"
          >
            Send on WhatsApp
          </a>
          <p className="text-[13px] text-muted">
            For safety we don&apos;t keep a copy of this link. Lost it? Make a new one and revoke
            this one.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {target && (
            <p className="text-[15px]">
              {target.displayName} can sign in with this link and take over their spot, with
              everything already split with them.
            </p>
          )}
          <Choice
            legend="Link works for"
            options={DURATIONS.map((d) => ({ value: d.value, label: d.label }))}
            value={duration}
            onChange={(v) => setDuration(v as Duration)}
          />
          {!target && (
            <Choice
              legend="How many people can use it"
              options={USES.map((n) => ({
                value: String(n),
                label: n === 1 ? "1 person" : `${n} people`,
              }))}
              value={String(uses)}
              onChange={(v) => setUses(Number(v))}
            />
          )}
          <Button size="lg" className="w-full" loading={pending} onClick={create}>
            Create link
          </Button>
        </div>
      )}
    </Sheet>
  );
}

function Choice({
  legend,
  options,
  value,
  onChange,
}: {
  legend: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">{legend}</legend>
      <div className="flex rounded-control bg-surface-sunken p-1">
        {options.map((o) => (
          <label
            key={o.value}
            className={cn(
              "flex-1 cursor-pointer rounded-[0.625rem] px-2 py-2 text-center text-sm font-medium transition-colors duration-tap",
              "has-focus-visible:outline-2 has-focus-visible:outline-primary",
              value === o.value ? "bg-surface text-ink shadow-card" : "text-muted hover:text-ink",
            )}
          >
            <input
              type="radio"
              name={legend}
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              className="sr-only"
            />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
