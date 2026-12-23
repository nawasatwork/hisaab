import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[60dvh] max-w-md flex-col items-center justify-center px-6 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">Nothing here</h1>
      <p className="mt-2 text-[15px] text-muted">
        This page doesn&apos;t exist, or it belongs to a group you&apos;re not in.
      </p>
      <Link
        href="/groups"
        className="mt-6 inline-flex h-11 items-center rounded-control bg-primary px-5 font-medium text-on-primary"
      >
        Your groups
      </Link>
    </main>
  );
}
