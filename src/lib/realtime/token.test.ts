import { describe, expect, it } from "vitest";
import { signPass, verifyPass, type ConnectClaims } from "./token";

const secret = "s".repeat(32);
const now = 1_800_000_000;
const connect: ConnectClaims = {
  p: "connect",
  g: "0b6c1a52-0000-4000-8000-000000000001",
  m: "0b6c1a52-0000-4000-8000-000000000002",
  n: "Ayesha",
  exp: now + 300,
};

describe("passes", () => {
  it("round-trips a genuine, unexpired pass", async () => {
    const pass = await signPass(secret, connect);
    expect(await verifyPass(secret, pass, "connect", now)).toEqual(connect);
  });

  it("refuses an expired pass, at the exact second and after", async () => {
    const pass = await signPass(secret, connect);
    expect(await verifyPass(secret, pass, "connect", connect.exp)).toBeNull();
    expect(await verifyPass(secret, pass, "connect", connect.exp + 1)).toBeNull();
  });

  it("never lets a pass made to connect be used to publish, or the reverse", async () => {
    const connectPass = await signPass(secret, connect);
    expect(await verifyPass(secret, connectPass, "publish", now)).toBeNull();
    const publishPass = await signPass(secret, { p: "publish", g: connect.g, exp: now + 60 });
    expect(await verifyPass(secret, publishPass, "connect", now)).toBeNull();
    expect(await verifyPass(secret, publishPass, "publish", now)).not.toBeNull();
  });

  it("refuses a pass signed with another secret", async () => {
    const pass = await signPass("t".repeat(32), connect);
    expect(await verifyPass(secret, pass, "connect", now)).toBeNull();
  });

  it("refuses edited claims: another group, member or expiry", async () => {
    const pass = await signPass(secret, connect);
    const [, signature] = pass.split(".");
    for (const edit of [{ g: "another-group" }, { m: "someone-else" }, { exp: now + 99_999 }]) {
      const body = Buffer.from(JSON.stringify({ ...connect, ...edit })).toString("base64url");
      expect(await verifyPass(secret, `${body}.${signature}`, "connect", now)).toBeNull();
    }
  });

  it("refuses garbage without throwing", async () => {
    for (const junk of ["", ".", "a.b", "a.b.c", "!!!.???", "x".repeat(5000)]) {
      expect(await verifyPass(secret, junk, "connect", now)).toBeNull();
    }
    // Validly signed, but not the shape of a pass.
    const odd = await signPass(secret, { p: "connect", g: "g", exp: now + 60 } as never);
    expect(await verifyPass(secret, odd, "connect", now)).toBeNull();
  });
});
