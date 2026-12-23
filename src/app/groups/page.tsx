import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { AvatarStack } from "@/components/ui/avatar-stack";
import { EmptyState } from "@/components/ui/empty-state";
import { RowSkeleton } from "@/components/ui/skeleton";
import { listMyGroups } from "@/server/groups";
import { requireUser } from "@/server/session";
import { CreateGroupButton } from "./create-group";

export const metadata: Metadata = { title: "Your groups" };

export default function GroupsPage() {
  return (
    <>
      <div className="mb-6 flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Your groups</h1>
        <CreateGroupButton />
      </div>
      <Suspense
        fallback={
          <div className="space-y-2 rounded-card bg-surface p-2 shadow-card" aria-hidden>
            <RowSkeleton />
            <RowSkeleton />
          </div>
        }
      >
        <GroupList />
      </Suspense>
    </>
  );
}

async function GroupList() {
  await connection();
  const user = await requireUser("/groups");
  const groups = await listMyGroups(user.id);

  if (groups.length === 0) {
    return (
      <div className="rounded-card bg-surface shadow-card">
        <EmptyState
          title="No groups yet"
          body="Make one for your flat, a trip, or the office chai fund. Then invite people with a link."
          action={<CreateGroupButton label="Make your first group" />}
        />
      </div>
    );
  }

  return (
    <ul className="divide-y divide-border overflow-hidden rounded-card bg-surface shadow-card">
      {groups.map((g) => (
        <li key={g.id}>
          <Link
            href={`/groups/${g.id}`}
            className="flex items-center gap-4 px-4 py-4 hover:bg-surface-sunken/60"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{g.name}</span>
              <span className="block text-[13px] text-muted">
                {g.memberCount} {g.memberCount === 1 ? "member" : "members"}
                {g.myRole === "admin" ? " · You're an admin" : ""}
              </span>
            </span>
            <AvatarStack names={g.memberNames} max={3} size="sm" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
