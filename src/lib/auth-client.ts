"use client";

import { createAuthClient } from "better-auth/client";
import { emailOTPClient } from "better-auth/client/plugins";

/**
 * Browser side of Better Auth. It calls the /api/auth/* endpoints over HTTP,
 * where the rate limiter runs. Same origin, so no baseURL is needed.
 */
export const authClient = createAuthClient({ plugins: [emailOTPClient()] });
