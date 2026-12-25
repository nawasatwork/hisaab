import type { Metadata } from "next";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { RowSkeleton, Skeleton } from "@/components/ui/skeleton";
import { getGroup } from "@/server/groups";
import { getLedger } from "@/server/ledger";
import { serverEnv } from "@/env";
import { requireUser } from "@/server/session";
import { GroupView } from "./group-view";

export const metadata: Metadata = { title: "Group" };

export default function GroupPage({ params }: PageProps<"/groups/[groupId]">) {
  return (
    <Suspense fallback={<GroupSkeleton />}>
      <Group params={params} />
    </Suspense>
  );
}

async function Group({ params }: Pick<PageProps<"/groups/[groupId]">, "params">) {
  await connection();
  const { groupId } = await params;
  const user = await requireUser(`/groups/${groupId}`);
  const [group, ledger] = await Promise.all([
    getGroup(user.id, groupId),
    getLedger(user.id, groupId),
  ]);
  // Not a member and no such group look the same, by design (RLS).
  if (!group || !ledger) notFound();
  return (
    <GroupView
      userId={user.id}
      group={group}
      ledger={ledger}
      groupUrl={`${serverEnv().baseUrl}/groups/${groupId}`}
    />
  );
}

function GroupSkeleton() {
  return (
    <div aria-hidden>
      <Skeleton className="mb-6 h-8 w-48" />
      <div className="space-y-2 rounded-card bg-surface p-2 shadow-card">
        <RowSkeleton />
        <RowSkeleton />
        <RowSkeleton />
      </div>
    </div>
  );
}
