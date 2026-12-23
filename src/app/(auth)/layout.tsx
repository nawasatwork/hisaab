import Link from "next/link";
import { Jaali } from "@/components/ui/jaali";

/** Sign-in and first-run screens: one calm card, the lattice behind it. */
export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden px-5 py-10">
      <Jaali opacity={0.12} cell={36} />
      <Link href="/" className="relative mb-6 text-2xl font-semibold tracking-tight">
        Hisaab <span lang="ur">حساب</span>
      </Link>
      <div className="relative w-full max-w-sm rounded-sheet bg-surface p-6 shadow-float">
        {children}
      </div>
    </main>
  );
}
