import { connection } from "next/server";
import { getAuth } from "@/server/auth";

// Better Auth's HTTP endpoints (sign-in, codes, OAuth callback, sign-out).
// Its rate limiter runs here, on HTTP requests, which is why the sign-in form
// calls these endpoints rather than auth.api from a server action.
export async function GET(request: Request) {
  await connection();
  return getAuth().handler(request);
}

export async function POST(request: Request) {
  await connection();
  return getAuth().handler(request);
}
