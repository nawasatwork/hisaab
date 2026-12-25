"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { promptInstall, useInstallState } from "@/pwa/install";

const itemClass =
  "min-h-11 w-full rounded-control px-3 text-left text-[15px] hover:bg-surface-sunken";

/**
 * "Install app" in the account menu (ADR 0013). Android and desktop Chrome
 * get the browser's own prompt; iPhone gets the two steps, because Safari
 * has no prompt. Hidden once installed, and where there's nothing to offer.
 */
export function InstallAppButton() {
  const state = useInstallState();
  const [steps, setSteps] = useState(false);

  if (state === "prompt") {
    return (
      <button type="button" className={itemClass} onClick={() => void promptInstall()}>
        Install app
      </button>
    );
  }

  if (state !== "ios") return null;

  return (
    <>
      <button type="button" className={itemClass} onClick={() => setSteps(true)}>
        Add to Home Screen
      </button>
      <Dialog
        open={steps}
        onClose={() => setSteps(false)}
        title="Add Hisaab to your Home Screen"
        description="It opens like an app, and works without a signal for groups you've opened."
        footer={<Button onClick={() => setSteps(false)}>Done</Button>}
      >
        <ol className="list-decimal space-y-2 pl-5 text-[15px]">
          <li>
            Tap <span className="font-medium">Share</span> (the square with an arrow) in the
            browser&apos;s toolbar.
          </li>
          <li>
            Choose <span className="font-medium">Add to Home Screen</span>, then{" "}
            <span className="font-medium">Add</span>.
          </li>
        </ol>
      </Dialog>
    </>
  );
}
