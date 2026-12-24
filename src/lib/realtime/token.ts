/**
 * Signed passes between the app and the real-time service (ADR 0011).
 *
 * Both sides share one secret. A pass is `base64url(claims).base64url(hmac)`,
 * HMAC-SHA-256 over the first part. The purpose (`p`) is inside the signed
 * claims, so a pass made to connect can never be used to publish.
 *
 * Web Crypto only, no dependencies: the same file runs in Node (the app) and
 * in Cloudflare's workerd (the service).
 */

/** A browser may open a socket for group `g` as member `m` (shown as `n`). */
export type ConnectClaims = { p: "connect"; g: string; m: string; n: string; exp: number };
/** The app may announce a change in group `g`. */
export type PublishClaims = { p: "publish"; g: string; exp: number };
export type Claims = ConnectClaims | PublishClaims;

/** How long a pass to connect lasts. The browser renews it while connected. */
export const CONNECT_TTL_SECONDS = 5 * 60;
/** Publishing happens right after the write; a minute is plenty. */
export const PUBLISH_TTL_SECONDS = 60;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  try {
    const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

const keys = new Map<string, Promise<CryptoKey>>();

function hmacKey(secret: string): Promise<CryptoKey> {
  let key = keys.get(secret);
  if (!key) {
    key = crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign", "verify"],
    );
    keys.set(secret, key);
  }
  return key;
}

export const nowSeconds = () => Math.floor(Date.now() / 1000);

export async function signPass(secret: string, claims: Claims): Promise<string> {
  const body = toBase64Url(encoder.encode(JSON.stringify(claims)));
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(body));
  return `${body}.${toBase64Url(new Uint8Array(signature))}`;
}

const isText = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max;

function parseClaims(value: unknown): Claims | null {
  if (!value || typeof value !== "object") return null;
  const c = value as Record<string, unknown>;
  if (!isText(c.g, 64) || typeof c.exp !== "number" || !Number.isInteger(c.exp)) return null;
  if (c.p === "publish") return { p: "publish", g: c.g, exp: c.exp };
  if (c.p === "connect" && isText(c.m, 64) && isText(c.n, 100)) {
    return { p: "connect", g: c.g, m: c.m, n: c.n, exp: c.exp };
  }
  return null;
}

/**
 * The claims of a genuine, unexpired pass for `purpose`, or null. The
 * signature check is Web Crypto's `verify`, which compares in constant time.
 */
export async function verifyPass<P extends Claims["p"]>(
  secret: string,
  pass: string,
  purpose: P,
  now = nowSeconds(),
): Promise<Extract<Claims, { p: P }> | null> {
  const [body, signature, extra] = pass.split(".");
  if (!body || !signature || extra !== undefined || pass.length > 2048) return null;
  const signatureBytes = fromBase64Url(signature);
  const bodyBytes = fromBase64Url(body);
  if (!signatureBytes || !bodyBytes) return null;
  const genuine = await crypto.subtle.verify(
    "HMAC",
    await hmacKey(secret),
    signatureBytes,
    encoder.encode(body),
  );
  if (!genuine) return null;
  let claims: Claims | null;
  try {
    claims = parseClaims(JSON.parse(decoder.decode(bodyBytes)));
  } catch {
    return null;
  }
  if (!claims || claims.p !== purpose || claims.exp <= now) return null;
  return claims as Extract<Claims, { p: P }>;
}
