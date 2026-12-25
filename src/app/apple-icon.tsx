import { ImageResponse } from "next/og";
import { IconArt } from "@/pwa/icon-art";

/** iPhone home-screen icon. iOS rounds the corners itself, so no corners and no transparency. */

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(<IconArt size={180} shape="full" scale={0.9} />, size);
}
