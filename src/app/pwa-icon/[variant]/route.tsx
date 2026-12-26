import { ImageResponse } from "next/og";
import { notFound } from "next/navigation";
import { IconArt } from "@/pwa/icon-art";

/**
 * Home-screen icons for the web app manifest (app/manifest.ts), generated
 * once at build time. They're not `icon` files on purpose: those would add a
 * <link> to every page, and browsers only need these when installing.
 */

const VARIANTS = {
  "any-192.png": { size: 192, shape: "rounded", scale: 1 },
  "any-512.png": { size: 512, shape: "rounded", scale: 1 },
  // Android cuts its own shape out of this one: keep the mark in the safe zone.
  "maskable-512.png": { size: 512, shape: "full", scale: 0.8 },
} as const;

type Variant = keyof typeof VARIANTS;

export function generateStaticParams() {
  return Object.keys(VARIANTS).map((variant) => ({ variant }));
}

export async function GET(_request: Request, { params }: RouteContext<"/pwa-icon/[variant]">) {
  const { variant } = await params;
  if (!(variant in VARIANTS)) notFound();
  const { size, shape, scale } = VARIANTS[variant as Variant];
  return new ImageResponse(<IconArt size={size} shape={shape} scale={scale} />, {
    width: size,
    height: size,
  });
}
