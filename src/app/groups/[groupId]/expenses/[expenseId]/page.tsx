import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { RowSkeleton, Skeleton } from "@/components/ui/skeleton";
import { getExpense } from "@/server/ledger";
import { requireUser } from "@/server/session";
import { ExpenseDetailView } from "./expense-detail";

export const metadata: Metadata = { title: "Expense" };

export default function ExpensePage({
  params,
}: PageProps<"/groups/[groupId]/expenses/[expenseId]">) {
  return (
    <Suspense fallback={<ExpenseSkeleton />}>
      <Expense params={params} />
    </Suspense>
  );
}

async function Expense({
  params,
}: Pick<PageProps<"/groups/[groupId]/expenses/[expenseId]">, "params">) {
  await connection();
  const { groupId, expenseId } = await params;
  const user = await requireUser(`/groups/${groupId}/expenses/${expenseId}`);
  const expense = await getExpense(user.id, groupId, expenseId);
  // Not a member, wrong group and no such expense all look the same (RLS).
  if (!expense) notFound();
  return <ExpenseDetailView userId={user.id} groupId={groupId} expense={expense} />;
}

function ExpenseSkeleton() {
  return (
    <div aria-hidden>
      <Skeleton className="mb-2 h-4 w-24" />
      <Skeleton className="mb-6 h-10 w-56" />
      <div className="space-y-2 rounded-card bg-surface p-2 shadow-card">
        <RowSkeleton />
        <RowSkeleton />
      </div>
    </div>
  );
}
