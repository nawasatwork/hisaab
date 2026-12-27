import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Optimistic check only: no session cookie → straight to sign-in, without
 * rendering the page first. It never decides access. Every page and action
 * re-checks the session against the database, and RLS decides what data
 * anyone sees.
 */
export function proxy(request: NextRequest) {
  if (getSessionCookie(request, { cookiePrefix: "hisaab" })) return NextResponse.next();
  const next = request.nextUrl.pathname + request.nextUrl.search;
  const url = new URL("/sign-in", request.url);
  url.searchParams.set("next", next);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/groups/:path*", "/welcome", "/account"],
};
