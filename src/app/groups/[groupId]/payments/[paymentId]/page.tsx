import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { RowSkeleton, Skeleton } from "@/components/ui/skeleton";
import { getPayment } from "@/server/ledger";
import { requireUser } from "@/server/session";
import { PaymentDetailView } from "./payment-detail";

export const metadata: Metadata = { title: "Payment" };

export default function PaymentPage({
  params,
}: PageProps<"/groups/[groupId]/payments/[paymentId]">) {
  return (
    <Suspense fallback={<PaymentSkeleton />}>
      <PaymentLoader params={params} />
    </Suspense>
  );
}

async function PaymentLoader({
  params,
}: Pick<PageProps<"/groups/[groupId]/payments/[paymentId]">, "params">) {
  await connection();
  const { groupId, paymentId } = await params;
  const user = await requireUser(`/groups/${groupId}/payments/${paymentId}`);
  const payment = await getPayment(user.id, groupId, paymentId);
  // Not a member, wrong group and no such payment all look the same (RLS).
  if (!payment) notFound();
  return <PaymentDetailView userId={user.id} groupId={groupId} payment={payment} />;
}

function PaymentSkeleton() {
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
