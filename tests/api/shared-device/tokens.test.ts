import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const tokens = await import("../../../apps/api/src/shared-device/tokens");
const session = await import("../../../apps/api/src/shared-device/session");

describe("shared-device secrets", () => {
  it("tells each secret apart by its prefix and shape", () => {
    const secret = tokens.newDeviceSecret();
    const code = tokens.newSetupCode();
    const sessionToken = tokens.newDeviceSessionToken();
    expect(tokens.isDeviceSecretShape(secret)).toBe(true);
    expect(tokens.isDeviceSecretShape(code)).toBe(false);
    expect(tokens.isSetupCodeShape(code)).toBe(true);
    expect(tokens.isSetupCodeShape(secret)).toBe(false);
    expect(tokens.isDeviceSessionToken(sessionToken)).toBe(true);
    expect(tokens.isDeviceSessionToken(secret)).toBe(false);
    // Better Auth's own tokens are letters and digits only.
    expect(tokens.isDeviceSessionToken("AbC123xyz")).toBe(false);
    expect(tokens.newDeviceSecret()).not.toBe(secret);
  });

  it("stores hashes and compares them in constant time", () => {
    const secret = tokens.newDeviceSecret();
    const hash = tokens.hashSecret(secret);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(secret);
    expect(tokens.sameDigest(hash, tokens.hashSecret(secret))).toBe(true);
    expect(tokens.sameDigest(hash, tokens.hashSecret(`${secret}x`))).toBe(
      false,
    );
    expect(tokens.sameDigest(hash, "short")).toBe(false);
  });

  it("keys badge codes with the server secret, ignoring scanner whitespace", () => {
    process.env.AUTH_SECRET ??= "test-secret-with-at-least-32-chars";
    const hash = tokens.hashBadgeCode("EMP-00042");
    expect(tokens.hashBadgeCode("  EMP-00042\r\n")).toBe(hash);
    expect(tokens.hashBadgeCode("EMP-00043")).not.toBe(hash);
    expect(hash).not.toContain("00042");
  });
});

describe("reading a shared device's request", () => {
  const secret = tokens.newDeviceSecret();
  const sessionToken = tokens.newDeviceSessionToken();

  it("finds the device cookie only when it has the right shape", () => {
    const name = session.deviceCookieName();
    expect(
      session.readDeviceSecret(
        new Headers({ cookie: `a=b; ${name}=${encodeURIComponent(secret)}` }),
      ),
    ).toBe(secret);
    expect(
      session.readDeviceSecret(new Headers({ cookie: `${name}=nope` })),
    ).toBeNull();
    expect(session.readDeviceSecret(new Headers())).toBeNull();
  });

  it("spots a device session in the session cookie or a Bearer header", () => {
    const signed = encodeURIComponent(`${sessionToken}.c2lnbmF0dXJl`);
    expect(
      session.carriesDeviceSessionToken(
        new Headers({ cookie: `better-auth.session_token=${signed}` }),
      ),
    ).toBe(true);
    expect(
      session.carriesDeviceSessionToken(
        new Headers({ cookie: `__Secure-better-auth.session_token=${signed}` }),
      ),
    ).toBe(true);
    expect(
      session.carriesDeviceSessionToken(
        new Headers({ authorization: `Bearer ${sessionToken}` }),
      ),
    ).toBe(true);
    // Read as Better Auth's bearer plugin reads it: any case, decoded.
    expect(
      session.carriesDeviceSessionToken(
        new Headers({
          authorization: `bearer ${encodeURIComponent(sessionToken).replace("_", "%5F")}.c2ln`,
        }),
      ),
    ).toBe(true);
    expect(
      session.carriesDeviceSessionToken(
        new Headers({ cookie: "better-auth.session_token=AbC123.sig" }),
      ),
    ).toBe(false);
    // The prefix elsewhere means nothing.
    expect(
      session.carriesDeviceSessionToken(
        new Headers({ cookie: `other=${sessionToken}` }),
      ),
    ).toBe(false);
  });

  it("reads cookies exactly as Better Auth does", () => {
    const signed = `${sessionToken}.c2lnbmF0dXJl`;
    const read = (cookie: string) =>
      session.cookieValues(new Headers({ cookie }));
    // Quotes are dropped.
    expect(
      read(`better-auth.session_token="${signed}"`).get(
        "better-auth.session_token",
      ),
    ).toBe(signed);
    // A value that doesn't decode is kept as it is, not skipped.
    expect(read("a=%E0%A4%A; a=second").get("a")).toBe("%E0%A4%A");
    // The first cookie of a name wins.
    expect(read("a=first; a=second").get("a")).toBe("first");
    // A part without "=" is skipped.
    expect(read("junk; b=1").get("b")).toBe("1");
    expect(
      session.carriesDeviceSessionToken(
        new Headers({ cookie: `better-auth.session_token="${signed}"` }),
      ),
    ).toBe(true);
    expect(
      session.carriesDeviceSessionToken(
        new Headers({
          cookie: `better-auth.session_token="${encodeURIComponent(signed).replace("_", "%5F")}"`,
        }),
      ),
    ).toBe(true);
  });

  it("knows when a request may carry a session at all", () => {
    expect(session.mayCarrySession(new Headers())).toBe(false);
    expect(session.mayCarrySession(new Headers({ cookie: "a=b" }))).toBe(false);
    expect(
      session.mayCarrySession(
        new Headers({ cookie: '__Secure-better-auth.session_token="x.y"' }),
      ),
    ).toBe(true);
    expect(
      session.mayCarrySession(new Headers({ authorization: "BEARER abc" })),
    ).toBe(true);
    expect(
      session.mayCarrySession(new Headers({ authorization: "Basic abc" })),
    ).toBe(false);
  });
});
