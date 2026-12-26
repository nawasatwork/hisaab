"use client";

import { Button } from "@/components/ui/button";

/** A full reload: the browser asks the network again for the screen that wasn't saved. */
export function RetryButton() {
  return (
    <Button variant="secondary" onClick={() => window.location.reload()}>
      Try again
    </Button>
  );
}
