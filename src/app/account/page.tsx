import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { RowSkeleton } from "@/components/ui/skeleton";
import { formatMoney } from "@/domain/money";
import { myStanding } from "@/server/account";
import { requireUser } from "@/server/session";
import { DeleteAccount } from "./delete-account";

export const metadata: Metadata = { title: "Your data and account" };

const linkClass =
  "inline-flex min-h-11 items-center rounded-control border border-border px-4 text-[15px] font-medium hover:bg-surface-sunken";

export default function AccountPage() {
  return (
    <>
      <h1 className="mb-6 text-2xl font-semibold tracking-tight">Your data and account</h1>
      <Suspense
        fallback={
          <div className="space-y-2 rounded-card bg-surface p-2 shadow-card" aria-hidden>
            <RowSkeleton />
            <RowSkeleton />
          </div>
        }
      >
        <AccountDetails />
      </Suspense>
    </>
  );
}

async function AccountDetails() {
  await connection();
  const user = await requireUser("/account");
  const groups = await myStanding(user.id);

  return (
    <div className="space-y-8">
      <section aria-labelledby="export-heading" className="rounded-card bg-surface p-5 shadow-card">
        <h2 id="export-heading" className="text-lg font-semibold">
          Download your data
        </h2>
        <p className="mt-1 text-[15px] text-muted">
          Everything you can see in Hisaab, to keep or take elsewhere.
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <a href="/api/account/export" download className={linkClass}>
            Everything (JSON)
          </a>
        </div>
        {groups.length > 0 && (
          <>
            <h3 className="mt-6 text-sm font-medium text-muted">
              Each group&apos;s expenses and payments, for a spreadsheet
            </h3>
            <ul className="mt-2 flex flex-wrap gap-3">
              {groups.map((g) => (
                <li key={g.id}>
                  <a href={`/api/groups/${g.id}/export`} download className={linkClass}>
                    {g.name} (CSV)
                  </a>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section aria-labelledby="delete-heading" className="rounded-card bg-surface p-5 shadow-card">
        <h2 id="delete-heading" className="text-lg font-semibold">
          Delete your account
        </h2>
        <p className="mt-1 text-[15px] text-muted">
          Your account, email and sign-in go for good. In your groups you become “Former member”:
          the expenses and payments you were part of stay, with what you wrote in them, so everyone
          else&apos;s balances still add up.
        </p>
        <DeleteAccount
          email={user.email}
          unsettled={groups
            .filter((g) => g.balance !== 0)
            .map((g) => ({
              name: g.name,
              text:
                g.balance > 0
                  ? `you're owed ${formatMoney(g.balance, { currency: true })}`
                  : `you owe ${formatMoney(-g.balance, { currency: true })}`,
            }))}
        />
      </section>
    </div>
  );
}
