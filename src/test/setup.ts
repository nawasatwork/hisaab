import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// Vitest runs without globals, so Testing Library can't register its own
// cleanup. Unmount after each test so component tests don't leak DOM.
afterEach(() => cleanup());
