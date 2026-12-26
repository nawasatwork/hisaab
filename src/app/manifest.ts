import type { MetadataRoute } from "next";

/**
 * What a phone needs to install Hisaab to its home screen (ADR 0013).
 * Opening the installed app lands on your groups; the service worker
 * (src/pwa/sw.ts) makes that work without a signal.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/groups",
    name: "Hisaab",
    short_name: "Hisaab",
    description: "Shared expenses for flatmates, friends and trips. Works offline.",
    start_url: "/groups",
    scope: "/",
    display: "standalone",
    // The light theme's page colour: the splash screen matches the first paint.
    background_color: "#f2f4f1",
    theme_color: "#f2f4f1",
    lang: "en",
    dir: "ltr",
    categories: ["finance", "productivity"],
    icons: [
      { src: "/pwa-icon/any-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/pwa-icon/any-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      {
        src: "/pwa-icon/maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
