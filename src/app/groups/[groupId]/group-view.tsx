"use client";

import { useRouter } from "next/navigation";
import { useActionState, useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { AvatarStack } from "@/components/ui/avatar-stack";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { CheckIcon, PencilIcon, PlusIcon, TrashIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { ListRow, type RowAction } from "@/components/ui/list-row";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import type { GroupDetail, Member } from "@/server/groups";
import type { Ledger } from "@/server/ledger";
import {
  addGhostMember,
  leaveGroup,
  removeMember,
  renameGroup,
  renameMember,
  revokeInvite,
  setMemberRole,
  type ActionResult,
} from "@/server/actions";
import { InviteSheet } from "./invite-sheet";
import { describeViewing } from "@/lib/realtime/client-logic";
import { useGroupSync, useSyncEngine, useSyncStatus } from "@/sync/react";
import { LedgerView, type ProblemHandlers } from "./ledger-view";
import { submitter } from "./submit";
import { SyncBanner } from "./sync-banner";
import { useLiveGroup } from "./use-live-group";

/** Group settings need the server. Said plainly when there's no connection. */
const NEEDS_CONNECTION = "That needs a connection. Try again when you're back online.";

const dateFormat = new Intl.DateTimeFormat("en-PK", { day: "numeric", month: "short" });

type SheetState =
  | { kind: "none" }
  | { kind: "rename-group" }
  | { kind: "add-ghost" }
  | { kind: "invite"; target?: Member }
  | { kind: "rename-member"; member: Member };

export function GroupView({
  userId,
  group,
  ledger: serverLedger,
  groupUrl,
}: {
  userId: string;
  group: GroupDetail;
  ledger: Ledger;
  groupUrl: string;
}) {
  const toast = useToast();
  const router = useRouter();
  const engine = useSyncEngine(userId);
  const status = useSyncStatus(engine);
  const { view, ledger, records } = useGroupSync(engine, group.id, serverLedger);
  const submit = useMemo(() => submitter(engine, group.id), [engine, group.id]);
  const problems = useMemo<ProblemHandlers>(
    () => ({
      discard: (n) => void engine?.discard(group.id, n),
      resend: (n, op) => void engine?.resend(group.id, n, op),
    }),
    [engine, group.id],
  );
  const waiting = view.outbox.filter((i) => i.status === "pending").length;
  const [sheet, setSheet] = useState<SheetState>({ kind: "none" });
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [pending, startTransition] = useTransition();
  const isAdmin = group.me.role === "admin";
  const close = () => setSheet({ kind: "none" });
  const getSeq = useCallback(
    () => engine?.group(group.id).snapshot?.seq ?? serverLedger.seq,
    [engine, group.id, serverLedger.seq],
  );
  const syncLedger = useCallback(
    () => engine?.sync(group.id) ?? Promise.resolve(),
    [engine, group.id],
  );
  const live = useLiveGroup({ groupId: group.id, meId: group.me.id, getSeq, syncLedger });

  // Removed from the group: the server page says so (not found).
  useEffect(() => {
    if (view.gone) router.refresh();
  }, [view.gone, router]);
  const viewing = describeViewing(live.viewing.map((p) => p.name));
  const [initialMemberIds] = useState(() => new Set(group.members.map((m) => m.id)));

  function perform(action: () => Promise<ActionResult>, success: string) {
    startTransition(async () => {
      const result = await action().catch((): ActionResult => ({
        ok: false,
        error: NEEDS_CONNECTION,
      }));
      toast(
        result.ok
          ? { message: success, tone: "positive" }
          : { message: result.error, tone: "negative" },
      );
    });
  }

  function actionsFor(member: Member): RowAction[] {
    const actions: RowAction[] = [];
    if (member.isGhost) {
      actions.push({
        label: "Invite",
        icon: <PlusIcon />,
        onAction: () => setSheet({ kind: "invite", target: member }),
      });
    }
    if (member.isMe || member.isGhost || isAdmin) {
      actions.push({
        label: "Rename",
        icon: <PencilIcon />,
        onAction: () => setSheet({ kind: "rename-member", member }),
      });
    }
    if (isAdmin && !member.isMe && !member.isGhost) {
      const promote = member.role !== "admin";
      actions.push({
        label: promote ? "Make admin" : "Make member",
        icon: <CheckIcon />,
        onAction: () =>
          perform(
            () => setMemberRole(group.id, member.id, promote ? "admin" : "member"),
            promote
              ? `${member.displayName} is now an admin`
              : `${member.displayName} is now a member`,
          ),
      });
    }
    if (isAdmin && !member.isMe) {
      actions.push({
        label: "Remove",
        icon: <TrashIcon />,
        tone: "danger",
        onAction: () =>
          perform(() => removeMember(group.id, member.id), `Removed ${member.displayName}`),
      });
    }
    return actions;
  }

  return (
    <div aria-busy={pending || undefined}>
      <div className="mb-6 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold tracking-tight">{group.name}</h1>
          <p className="mt-1 text-sm text-muted">
            {group.members.length} {group.members.length === 1 ? "member" : "members"}
            {isAdmin ? " · You're an admin" : ""}
          </p>
          {viewing && (
            <p className="mt-2 flex items-center gap-2 text-[13px] text-muted">
              <AvatarStack names={live.viewing.map((p) => p.name)} size="sm" />
              <span>{viewing}</span>
            </p>
          )}
          {/* Says it in words when someone else's change appears. */}
          <p role="status" className="sr-only">
            {live.liveUpdates > 0 ? `Updated with the latest changes (${live.liveUpdates})` : ""}
          </p>
        </div>
        {isAdmin && (
          <Button
            variant="secondary"
            size="icon"
            aria-label="Rename group"
            onClick={() => setSheet({ kind: "rename-group" })}
          >
            <PencilIcon />
          </Button>
        )}
      </div>

      <SyncBanner status={status} waiting={waiting} />

      <LedgerView
        groupId={group.id}
        groupName={group.name}
        groupUrl={groupUrl}
        ledger={ledger}
        records={records}
        submit={submit}
        online={status.online}
        problems={problems}
      />

      <div className="mt-8 mb-3 flex flex-wrap gap-2">
        <Button
          variant="secondary"
          leadingIcon={<PlusIcon size={18} />}
          onClick={() => setSheet({ kind: "invite" })}
        >
          Invite people
        </Button>
        <Button variant="ghost" onClick={() => setSheet({ kind: "add-ghost" })}>
          Add someone by name
        </Button>
      </div>

      <section aria-labelledby="members-heading" className="mt-4">
        <h2 id="members-heading" className="mb-2 text-sm font-medium text-muted">
          Members
        </h2>
        <ul className="divide-y divide-border overflow-hidden rounded-card bg-surface shadow-card">
          {group.members.map((m) => (
            <ListRow
              key={m.id}
              enter={!initialMemberIds.has(m.id)}
              leading={<AvatarStack names={[m.displayName]} size="md" />}
              title={m.isMe ? `${m.displayName} (you)` : m.displayName}
              subtitle={m.isGhost ? "Not signed up yet" : m.role === "admin" ? "Admin" : "Member"}
              actions={actionsFor(m)}
            />
          ))}
        </ul>
        <p className="mt-2 text-[13px] text-muted">
          Swipe a person for options, or tab to them with a keyboard.
        </p>
      </section>

      {group.invites.length > 0 && (
        <section aria-labelledby="invites-heading" className="mt-8">
          <h2 id="invites-heading" className="mb-2 text-sm font-medium text-muted">
            Active invite links
          </h2>
          <ul className="divide-y divide-border overflow-hidden rounded-card bg-surface shadow-card">
            {group.invites.map((inv) => (
              <li key={inv.id} className="flex items-center gap-3 px-4 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium">
                    {inv.targetName ? `For ${inv.targetName}` : "Group link"}
                  </span>
                  <span className="block text-[13px] text-muted">
                    By {inv.createdByMe ? "you" : inv.createdBy} · {inv.useCount} of {inv.maxUses}{" "}
                    used · until {dateFormat.format(inv.expiresAt)}
                  </span>
                </span>
                {(isAdmin || inv.createdByMe) && (
                  <Button
                    variant="ghost"
                    onClick={() => perform(() => revokeInvite(group.id, inv.id), "Link revoked")}
                  >
                    Revoke
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mt-10 border-t border-border pt-6">
        <Button variant="ghost" className="text-negative" onClick={() => setConfirmLeave(true)}>
          Leave group
        </Button>
      </div>

      <Dialog
        open={confirmLeave}
        onClose={() => setConfirmLeave(false)}
        title={`Leave ${group.name}?`}
        description="You'll lose access until someone invites you again. Your history stays in the group."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmLeave(false)}>
              Stay
            </Button>
            <Button
              variant="danger"
              loading={pending}
              onClick={() =>
                startTransition(async () => {
                  const result = await leaveGroup(group.id).catch((): ActionResult => ({
                    ok: false,
                    error: NEEDS_CONNECTION,
                  }));
                  if (!result.ok) {
                    setConfirmLeave(false);
                    toast({ message: result.error, tone: "negative" });
                  }
                })
              }
            >
              Leave
            </Button>
          </>
        }
      />

      <NameSheet
        open={sheet.kind === "rename-group"}
        onClose={close}
        title="Rename group"
        label="Group name"
        defaultValue={group.name}
        maxLength={60}
        action={renameGroup.bind(null, group.id)}
        submit="Save"
        onDone={() => toast({ message: "Group renamed", tone: "positive" })}
      />
      <NameSheet
        open={sheet.kind === "add-ghost"}
        onClose={close}
        title="Add someone by name"
        label="Their name"
        hint="For people who haven't signed up yet. They can claim this spot later with an invite."
        maxLength={40}
        action={addGhostMember.bind(null, group.id)}
        submit="Add"
        onDone={() => toast({ message: "Added", tone: "positive" })}
      />
      {sheet.kind === "rename-member" && (
        <NameSheet
          open
          onClose={close}
          title={
            sheet.member.isMe ? "Your name in this group" : `Rename ${sheet.member.displayName}`
          }
          label="Name"
          defaultValue={sheet.member.displayName}
          maxLength={40}
          action={renameMember.bind(null, group.id, sheet.member.id)}
          submit="Save"
          onDone={() => toast({ message: "Name saved", tone: "positive" })}
        />
      )}
      <InviteSheet
        open={sheet.kind === "invite"}
        onClose={close}
        groupId={group.id}
        groupName={group.name}
        {...(sheet.kind === "invite" && sheet.target ? { target: sheet.target } : {})}
      />
    </div>
  );
}

function NameSheet(props: {
  open: boolean;
  onClose: () => void;
  title: string;
  label: string;
  hint?: string;
  defaultValue?: string;
  maxLength: number;
  submit: string;
  action: (state: unknown, form: FormData) => Promise<ActionResult>;
  onDone: () => void;
}) {
  const [state, formAction, pending] = useActionState(async (previous: unknown, form: FormData) => {
    const result = await props
      .action(previous, form)
      .catch((): ActionResult => ({ ok: false, error: NEEDS_CONNECTION }));
    if (result.ok) {
      props.onDone();
      props.onClose();
    }
    return result;
  }, null);
  const error = state && !state.ok ? state.error : undefined;
  return (
    <Sheet open={props.open} onClose={props.onClose} title={props.title}>
      <form action={formAction} className="space-y-4">
        <Input
          label={props.label}
          name="name"
          defaultValue={props.defaultValue}
          maxLength={props.maxLength}
          required
          autoComplete="off"
          {...(props.hint ? { hint: props.hint } : {})}
          {...(error ? { error } : {})}
        />
        <Button type="submit" size="lg" className="w-full" loading={pending}>
          {props.submit}
        </Button>
      </form>
    </Sheet>
  );
}
