/**
 * Where to go after sign-in, from a `?next=` parameter. Only same-site paths
 * are allowed: "/groups/123" yes; "https://evil.example", "//evil.example" and
 * "/\evil.example" (which browsers treat as protocol-relative) no.
 */
export function safeNext(value: string | null | undefined, fallback = "/groups"): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) {
    return fallback;
  }
  try {
    const url = new URL(value, "https://hisaab.invalid");
    if (url.origin !== "https://hisaab.invalid") return fallback;
    return url.pathname + url.search + url.hash;
  } catch {
    return fallback;
  }
}
