import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { AvatarStack } from "@/components/ui/avatar-stack";
import { ToastProvider } from "@/components/ui/toast";
import { signOut } from "@/server/actions";
import { getSessionUser } from "@/server/session";

export default function GroupsLayout({ children }: LayoutProps<"/groups">) {
  return (
    <ToastProvider>
      <header className="sticky top-0 z-20 border-b border-border bg-bg/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-2xl items-center justify-between px-5">
          <Link href="/groups" className="text-lg font-semibold tracking-tight">
            Hisaab
          </Link>
          <Suspense fallback={<span className="size-9 rounded-full bg-surface-sunken" />}>
            <Account />
          </Suspense>
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-5 pt-6 pb-24">{children}</main>
    </ToastProvider>
  );
}

async function Account() {
  await connection();
  const user = await getSessionUser();
  if (!user) return null;
  return (
    <details className="relative">
      <summary
        className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-control px-1 [&::-webkit-details-marker]:hidden"
        aria-label={`Account: ${user.name || user.email}`}
      >
        <AvatarStack names={[user.name || user.email]} size="sm" />
      </summary>
      <div className="absolute right-0 mt-2 w-60 rounded-card bg-surface p-2 shadow-float">
        <p className="truncate px-3 pt-2 font-medium">{user.name}</p>
        <p className="truncate px-3 pb-2 text-sm text-muted">{user.email}</p>
        <form action={signOut}>
          <button
            type="submit"
            className="min-h-11 w-full rounded-control px-3 text-left text-[15px] hover:bg-surface-sunken"
          >
            Sign out
          </button>
        </form>
      </div>
    </details>
  );
}
