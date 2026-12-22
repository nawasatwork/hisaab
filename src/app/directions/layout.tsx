import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Design directions",
  robots: { index: false },
};

const directions = [
  { href: "/directions/a", label: "A · Ajrak" },
  { href: "/directions/b", label: "B · Bazaar" },
  { href: "/directions/c", label: "C · Jaali" },
] as const;

/** M1 Phase A: a temporary review area. Removed once a direction is chosen. */
export default function DirectionsLayout({ children }: LayoutProps<"/directions">) {
  return (
    <div className="min-h-dvh bg-neutral-100 text-neutral-900">
      <nav
        aria-label="Design directions"
        className="sticky top-0 z-10 border-b border-black/10 bg-white/85 backdrop-blur"
      >
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3">
          <span className="font-semibold">Hisaab · pick a direction</span>
          <ul className="flex gap-2">
            {directions.map((d) => (
              <li key={d.href}>
                <Link
                  href={d.href}
                  className="rounded-full px-3 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900"
                >
                  {d.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </nav>
      <main className="space-y-10 px-5 py-10">{children}</main>
    </div>
  );
}
