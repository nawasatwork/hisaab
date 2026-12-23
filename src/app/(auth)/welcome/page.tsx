import type { Metadata } from "next";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { safeNext } from "@/lib/safe-next";
import { getSessionUser } from "@/server/session";
import { NameForm } from "./name-form";

export const metadata: Metadata = { title: "Welcome" };

export default function WelcomePage({ searchParams }: PageProps<"/welcome">) {
  return (
    <>
      <h1 className="text-xl font-semibold">What should we call you?</h1>
      <p className="mt-1 text-[15px] text-muted">
        Your groups see this name. You can use a different one in each group later.
      </p>
      <Suspense fallback={<Skeleton className="mt-6 h-28 w-full" />}>
        <Welcome searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Welcome({ searchParams }: Pick<PageProps<"/welcome">, "searchParams">) {
  await connection();
  const user = await getSessionUser();
  const params = await searchParams;
  const next = safeNext(typeof params.next === "string" ? params.next : null);
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(next)}`);
  return <NameForm next={next} defaultName={user.name} />;
}
