import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Jaali } from "@/components/ui/jaali";
import { Skeleton } from "@/components/ui/skeleton";
import { toAppError } from "@/db/errors";
import { clientIp, enforceRateLimit, previewInvite } from "@/server/groups";
import { getSessionUser } from "@/server/session";
import { JoinButton } from "./join-button";

export const metadata: Metadata = {
  title: "Join a group",
  // Invite links are private; keep them out of search results.
  robots: { index: false, follow: false },
};

export default function JoinPage({ params }: PageProps<"/join/[token]">) {
  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden px-5 py-10">
      <Jaali opacity={0.12} cell={36} />
      <Link href="/" className="relative mb-6 text-2xl font-semibold tracking-tight">
        Hisaab <span lang="ur">حساب</span>
      </Link>
      <div className="relative w-full max-w-sm rounded-sheet bg-surface p-6 shadow-float">
        <Suspense fallback={<Skeleton className="h-36 w-full" />}>
          <Invite params={params} />
        </Suspense>
      </div>
    </main>
  );
}

async function Invite({ params }: Pick<PageProps<"/join/[token]">, "params">) {
  await connection();
  const { token } = await params;
  try {
    await enforceRateLimit(`invite:preview:${await clientIp()}`, 600, 120);
  } catch (error) {
    if (!toAppError(error)) throw error;
    return (
      <Message
        title="Slow down a little"
        body="Too many invite links opened. Try again in a few minutes."
      />
    );
  }
  const user = await getSessionUser();
  // New accounts choose the name the group will see before joining.
  if (user && !user.name.trim()) redirect(`/welcome?next=${encodeURIComponent(`/join/${token}`)}`);
  const invite = await previewInvite(user?.id ?? null, token);

  if (invite.status === "invalid") {
    return (
      <Message
        title="This link doesn't work"
        body="It may have expired, been used up, or been revoked. Ask whoever sent it for a new one."
      />
    );
  }

  const joinTarget = `/join/${token}`;
  return (
    <>
      <p className="text-sm font-medium tracking-wide text-accent uppercase">You&apos;re invited</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">{invite.groupName}</h1>
      <p className="mt-2 text-[15px] text-muted">
        {invite.inviterName} invited you
        {invite.targetName ? ` as ${invite.targetName}` : ""}. {invite.memberCount}{" "}
        {invite.memberCount === 1 ? "member" : "members"} so far.
      </p>
      <div className="mt-6">
        {invite.status === "member" ? (
          <Link
            href={`/groups/${invite.groupId}`}
            className="flex h-13 items-center justify-center rounded-control bg-primary px-6 font-medium text-on-primary"
          >
            You&apos;re in. Open the group
          </Link>
        ) : user ? (
          <JoinButton token={token} />
        ) : (
          <Link
            href={`/sign-in?next=${encodeURIComponent(joinTarget)}`}
            className="flex h-13 items-center justify-center rounded-control bg-primary px-6 font-medium text-on-primary"
          >
            Sign in to join
          </Link>
        )}
      </div>
    </>
  );
}

function Message({ title, body }: { title: string; body: string }) {
  return (
    <>
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="mt-2 text-[15px] text-muted">{body}</p>
      <Link
        href="/"
        className="mt-6 inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4"
      >
        Go to Hisaab
      </Link>
    </>
  );
}
