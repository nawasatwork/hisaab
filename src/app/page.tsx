import Link from "next/link";

// Placeholder. The real landing page arrives in M9.
export default function Home() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-4 px-6">
      <h1 className="text-4xl font-semibold tracking-tight">
        Hisaab <span lang="ur">حساب</span>
      </h1>
      <p className="text-lg">
        Shared expenses for flatmates, friends and trips. Built to keep working when the network
        doesn&apos;t.
      </p>
      <p className="text-sm text-muted">
        Under construction.{" "}
        <Link href="/design" className="font-medium text-primary underline underline-offset-4">
          See the design system
        </Link>
      </p>
    </main>
  );
}
