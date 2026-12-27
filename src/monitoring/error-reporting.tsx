"use client";

import { useEffect } from "react";
import { listenForErrors } from "./client";

/** Mounted once in the root layout: reports uncaught browser errors (ADR 0014). */
export function ErrorReporting() {
  useEffect(() => listenForErrors(), []);
  return null;
}
