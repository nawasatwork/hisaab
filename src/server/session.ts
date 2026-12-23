import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getAuth } from "./auth";

export type SessionUser = { id: string; name: string; email: string; image: string | null };

/**
 * The signed-in user, or null. Checked against the session table on every
 * request (proxy.ts only looks for the cookie). Cached per request, so many
 * components can ask without extra queries.
 */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) return null;
  const { id, name, email, image } = session.user;
  return { id, name, email, image: image ?? null };
});

/** The signed-in user, or a redirect to sign-in that comes back to `returnTo`. */
export async function requireUser(returnTo: string): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(returnTo)}`);
  if (!user.name.trim()) redirect(`/welcome?next=${encodeURIComponent(returnTo)}`);
  return user;
}
