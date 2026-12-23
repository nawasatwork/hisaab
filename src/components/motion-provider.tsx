"use client";

import { LazyMotion, MotionConfig } from "motion/react";
import type { ReactNode } from "react";
import { useForcedReducedMotion } from "@/design/reduced-motion";

// The animation engine (including drag, which sheets and swipe rows need) is
// fetched after hydration instead of shipping in the first route's JS.
const loadFeatures = () => import("./motion-features").then((m) => m.default);

export function MotionProvider({ children }: { children: ReactNode }) {
  const forced = useForcedReducedMotion();
  return (
    <LazyMotion features={loadFeatures} strict>
      {/* "user" follows the OS setting; Motion then skips transform animations. */}
      <MotionConfig reducedMotion={forced ? "always" : "user"}>{children}</MotionConfig>
    </LazyMotion>
  );
}
