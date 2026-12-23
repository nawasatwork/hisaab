import type { Metadata } from "next";
import { ToastProvider } from "@/components/ui/toast";
import { Controls } from "./controls";
import { Foundations } from "./foundations";
import { ComponentGallery } from "./gallery";

export const metadata: Metadata = {
  title: "Design system · Hisaab",
  description:
    "Hisaab's design system, Jaali: colour tokens, type, motion and components, in light and dark.",
};

/**
 * Living reference for the design system (ADR 0006). Every component in
 * src/components/ui appears here in both themes, with reduced motion
 * togglable. The e2e suite scans this page with axe in both themes.
 */
export default function DesignPage() {
  return (
    <ToastProvider>
      <main className="mx-auto max-w-2xl px-5 pt-6 pb-24">
        <header className="mb-8">
          <p className="text-sm font-medium tracking-wide text-accent uppercase">Hisaab · Jaali</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight">Design system</h1>
          <p className="mt-2 text-[15px] text-muted">
            Tokens, motion and components. Calm, warm and exact: money in mono digits, motion that
            settles without bouncing, every text colour checked against WCAG AA in CI.
          </p>
        </header>
        <Controls />
        <Foundations />
        <ComponentGallery />
      </main>
    </ToastProvider>
  );
}
