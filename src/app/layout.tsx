import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Noto_Sans_Arabic } from "next/font/google";
import { Suspense } from "react";
import { MotionProvider } from "@/components/motion-provider";
import { ErrorReporting } from "@/monitoring/error-reporting";
import { PageAnalytics } from "@/monitoring/page-analytics";
import { AppUpdates } from "@/pwa/app-updates";
import { ThemeSync } from "@/design/theme";
import { themeScript } from "@/design/theme-script";
import "./globals.css";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" });
// Urdu numerals only. Not preloaded: the browser fetches it only when
// Arabic-script glyphs actually render (unicode-range), so it costs the first
// route nothing.
const urdu = Noto_Sans_Arabic({
  subsets: ["arabic"],
  variable: "--font-urdu-numerals",
  preload: false,
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "Hisaab", template: "%s · Hisaab" },
  description: "Shared expenses for flatmates, friends and trips. Works offline.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f2f4f1" },
    { media: "(prefers-color-scheme: dark)", color: "#0c1110" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      data-theme="light"
      suppressHydrationWarning
      className={`${geist.variable} ${geistMono.variable} ${urdu.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="bg-bg font-sans text-ink antialiased">
        <ThemeSync />
        <ErrorReporting />
        <MotionProvider>{children}</MotionProvider>
        <Suspense fallback={null}>
          <AppUpdates />
          <PageAnalytics />
        </Suspense>
      </body>
    </html>
  );
}
