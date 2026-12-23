import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { serverEnv } from "@/env";
import { safeNext } from "@/lib/safe-next";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in" };

export default function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  return (
    <>
      <h1 className="text-xl font-semibold">Sign in</h1>
      <p className="mt-1 text-[15px] text-muted">New here? Signing in creates your account.</p>
      <Suspense fallback={<FormSkeleton />}>
        <SignInOptions searchParams={searchParams} />
      </Suspense>
    </>
  );
}

// Reads the request (the ?next= target) and runtime env, so it streams in
// behind the boundary while the card above is static.
async function SignInOptions({ searchParams }: Pick<PageProps<"/sign-in">, "searchParams">) {
  await connection();
  const params = await searchParams;
  const next = safeNext(typeof params.next === "string" ? params.next : null);
  return <SignInForm next={next} googleEnabled={serverEnv().googleEnabled} />;
}

function FormSkeleton() {
  return (
    <div className="mt-6 space-y-3" aria-hidden>
      <Skeleton className="h-5 w-16" />
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-11 w-full" />
    </div>
  );
}
