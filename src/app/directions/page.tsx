import Link from "next/link";

const options = [
  {
    href: "/directions/a",
    name: "A · Ajrak",
    line: "A block-printed family ledger. Warm, crafted, quietly confident.",
  },
  {
    href: "/directions/b",
    name: "B · Bazaar",
    line: "Loud colour, big numbers, a grin. Splitting the bill as a night out.",
  },
  {
    href: "/directions/c",
    name: "C · Jaali",
    line: "Light through a carved screen. Calm, precise, quietly premium.",
  },
];

export default function DirectionsIndex() {
  return (
    <section className="mx-auto max-w-3xl space-y-6">
      <h1 className="text-3xl font-semibold tracking-tight">Three directions for Hisaab</h1>
      <p className="text-lg text-neutral-700">
        Same screen, same data, three personalities. Each shows light and dark side by side.
      </p>
      <ul className="grid gap-3">
        {options.map((o) => (
          <li key={o.href}>
            <Link
              href={o.href}
              className="block rounded-2xl border border-black/10 bg-white p-5 hover:border-black/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900"
            >
              <span className="block text-lg font-semibold">{o.name}</span>
              <span className="block text-neutral-700">{o.line}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
