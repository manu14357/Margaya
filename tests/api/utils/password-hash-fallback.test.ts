import { afterEach, describe, expect, it, vi } from "vitest";

// A Node.js without Argon2: 24.0 to 24.6, or a build on an OpenSSL older
// than 3.2.
vi.mock("node:crypto", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:crypto")>()),
  argon2: undefined,
  argon2Sync: undefined,
}));

const {
  argon2Available,
  BCRYPT_SHA256_COST,
  hashPassword,
  passwordHashNeedsUpgrade,
  verifyPasswordHash,
} = await import("../../../apps/api/src/utils/password-hash");

const PASSWORD = "correct horse battery staple";
const LONG = "a".repeat(72);

afterEach(() => {
  vi.restoreAllMocks();
});

describe("password hashes without Argon2", () => {
  it("stores bcrypt at cost 12 over a SHA-256 digest, and says so once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(argon2Available()).toBe(false);
    expect(BCRYPT_SHA256_COST).toBe(12);
    const hash = await hashPassword(PASSWORD);
    expect(hash).toMatch(/^\$bcrypt-sha256\$2b\$12\$[./A-Za-z0-9]{53}$/);
    expect(await verifyPasswordHash(hash, PASSWORD)).toBe(true);
    expect(await verifyPasswordHash(hash, "not the password")).toBe(false);
    expect(passwordHashNeedsUpgrade(hash)).toBe(false);

    await hashPassword(PASSWORD);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("Node.js 24.7");
    expect(JSON.stringify(warn.mock.calls)).not.toContain(PASSWORD);
  });

  it("counts every byte of a long password", async () => {
    const hash = await hashPassword(`${LONG}X`);
    expect(await verifyPasswordHash(hash, `${LONG}X`)).toBe(true);
    expect(await verifyPasswordHash(hash, `${LONG}Y`)).toBe(false);
    expect(await verifyPasswordHash(hash, LONG)).toBe(false);
  });

  it("still verifies and replaces old bcrypt hashes", async () => {
    const legacy =
      "$2b$10$xBNW9TyatKIKC894tFYZd.5lHaF5Ly.1qYUM8U/D6YME682R4fGkO";
    expect(await verifyPasswordHash(legacy, PASSWORD)).toBe(true);
    expect(passwordHashNeedsUpgrade(legacy)).toBe(true);
  });

  it("can't check an Argon2id hash, says so once, and leaves it in place", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const stored =
      "$argon2id$v=19$m=65536,t=2,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc";
    expect(await verifyPasswordHash(stored, "password")).toBe(false);
    expect(await verifyPasswordHash(stored, "password")).toBe(false);
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]?.[0])).toContain("Node.js 24.7");
    expect(passwordHashNeedsUpgrade(stored)).toBe(false);
  });

  it("is also used when the function is there but the algorithm is not", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.resetModules();
    const unsupported = () => {
      throw new Error("Argon2 is not supported by this OpenSSL");
    };
    vi.doMock("node:crypto", async (importOriginal) => ({
      ...(await importOriginal<typeof import("node:crypto")>()),
      argon2: unsupported,
      argon2Sync: unsupported,
    }));
    const fresh = await import("../../../apps/api/src/utils/password-hash");
    expect(fresh.argon2Available()).toBe(false);
    const hash = await fresh.hashPassword(PASSWORD);
    expect(hash).toMatch(/^\$bcrypt-sha256\$2b\$12\$/);
    expect(await fresh.verifyPasswordHash(hash, PASSWORD)).toBe(true);
  });
});
