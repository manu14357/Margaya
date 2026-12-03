import bcrypt from "bcryptjs";
import { describe, expect, it } from "vitest";
import {
  ARGON2_MEMORY_KIB,
  ARGON2_PARALLELISM,
  ARGON2_PASSES,
  argon2Available,
  hashPassword,
  passwordHashNeedsUpgrade,
  verifyPasswordHash,
} from "../../../apps/api/src/utils/password-hash";

const PASSWORD = "correct horse battery staple";

// Rows written before this change: bcrypt at cost 10, as bcryptjs stored them.
const LEGACY_HASH =
  "$2b$10$xBNW9TyatKIKC894tFYZd.5lHaF5Ly.1qYUM8U/D6YME682R4fGkO";
// The same, for a 73-character password: 72 times "a", then "X".
const LEGACY_LONG_HASH =
  "$2b$10$qXx9rzxnRN.adTa513NQYu5XCfIBhyXpWttbEhaZB2hBbAU27FjM2";
const LONG = "a".repeat(72);

describe("new password hashes", () => {
  it("uses Argon2id with the documented parameters", async () => {
    expect(argon2Available()).toBe(true);
    expect([ARGON2_MEMORY_KIB, ARGON2_PASSES, ARGON2_PARALLELISM]).toEqual([
      19_456, 2, 1,
    ]);
    const hash = await hashPassword(PASSWORD);
    // A 16-byte salt and a 32-byte tag, base64 without padding.
    expect(hash).toMatch(
      /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/,
    );
  });

  it("round-trips, and refuses another password", async () => {
    const hash = await hashPassword(PASSWORD);
    expect(await verifyPasswordHash(hash, PASSWORD)).toBe(true);
    expect(await verifyPasswordHash(hash, `${PASSWORD} `)).toBe(false);
    expect(await verifyPasswordHash(hash, "")).toBe(false);
    expect(passwordHashNeedsUpgrade(hash)).toBe(false);
  });

  it("salts every hash", async () => {
    const [first, second] = await Promise.all([
      hashPassword(PASSWORD),
      hashPassword(PASSWORD),
    ]);
    expect(first).not.toBe(second);
    expect(await verifyPasswordHash(second, PASSWORD)).toBe(true);
  });

  it("counts every byte of a long password", async () => {
    const hash = await hashPassword(`${LONG}X`);
    expect(await verifyPasswordHash(hash, `${LONG}X`)).toBe(true);
    expect(await verifyPasswordHash(hash, `${LONG}Y`)).toBe(false);
    expect(await verifyPasswordHash(hash, LONG)).toBe(false);

    const longest = "é".repeat(127);
    const edge = await hashPassword(`${longest}a`);
    expect(await verifyPasswordHash(edge, `${longest}a`)).toBe(true);
    expect(await verifyPasswordHash(edge, `${longest}b`)).toBe(false);
  });

  it("agrees with the Argon2 reference implementation", async () => {
    // From the reference implementation's own test suite.
    const reference =
      "$argon2id$v=19$m=65536,t=2,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc";
    expect(await verifyPasswordHash(reference, "password")).toBe(true);
    expect(await verifyPasswordHash(reference, "Password")).toBe(false);
    // Stronger than what is written today, so it is left alone.
    expect(passwordHashNeedsUpgrade(reference)).toBe(false);
  });

  it("handles many hashes at once", async () => {
    const hashes = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        hashPassword(`${PASSWORD}${index}`),
      ),
    );
    const checks = await Promise.all(
      hashes.map((hash, index) =>
        verifyPasswordHash(hash, `${PASSWORD}${index}`),
      ),
    );
    expect(checks).toEqual(Array(8).fill(true));
  });
});

describe("hashes stored by older versions", () => {
  it("still verifies bcrypt at cost 10", async () => {
    expect(await verifyPasswordHash(LEGACY_HASH, PASSWORD)).toBe(true);
    expect(await verifyPasswordHash(LEGACY_HASH, "not the password")).toBe(
      false,
    );
    expect(passwordHashNeedsUpgrade(LEGACY_HASH)).toBe(true);
  });

  it("verifies every bcrypt variant bcryptjs wrote", async () => {
    for (const cost of [4, 10]) {
      const hash = await bcrypt.hash(PASSWORD, cost);
      expect(await verifyPasswordHash(hash, PASSWORD)).toBe(true);
      expect(passwordHashNeedsUpgrade(hash)).toBe(true);
      const older = hash.replace("$2b$", "$2a$");
      expect(await verifyPasswordHash(older, PASSWORD)).toBe(true);
      expect(passwordHashNeedsUpgrade(older)).toBe(true);
    }
  });

  it("checks a long bcrypt password as before: only its first 72 bytes", async () => {
    expect(await verifyPasswordHash(LEGACY_LONG_HASH, `${LONG}X`)).toBe(true);
    expect(await verifyPasswordHash(LEGACY_LONG_HASH, `${LONG}Y`)).toBe(true);
    expect(await verifyPasswordHash(LEGACY_LONG_HASH, "a".repeat(71))).toBe(
      false,
    );
  });

  it("replaces weaker Argon2id parameters, and the bcrypt fallback form", async () => {
    expect(
      passwordHashNeedsUpgrade(
        "$argon2id$v=19$m=4096,t=3,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc",
      ),
    ).toBe(true);
    expect(
      passwordHashNeedsUpgrade(
        "$argon2id$v=19$m=19456,t=1,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc",
      ),
    ).toBe(true);
    const inner = await bcrypt.hash("anything", 4);
    expect(passwordHashNeedsUpgrade(`$bcrypt-sha256${inner}`)).toBe(true);
  });
});

describe("stored values that are not a usable hash", () => {
  it("never match and never throw", async () => {
    for (const hash of [
      "",
      "plain text",
      PASSWORD,
      "$2b$10$tooshort",
      "$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHQ",
      "$argon2id$v=19$m=19456,t=2,p=1$$",
      "$argon2i$v=19$m=65536,t=2,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc",
      "$argon2id$v=16$m=65536,t=2,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc",
      "$bcrypt-sha256$2b$12$tooshort",
    ]) {
      expect(await verifyPasswordHash(hash, PASSWORD), hash).toBe(false);
      expect(await verifyPasswordHash(hash, ""), hash).toBe(false);
    }
  });

  it("refuses parameters that would make one check very expensive", async () => {
    const tag = "CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc";
    for (const parameters of [
      "m=4194304,t=2,p=1",
      "m=9999999,t=2,p=1",
      "m=19456,t=99,p=1",
      "m=19456,t=2,p=64",
      "m=4,t=2,p=1",
      "m=19456,t=0,p=1",
    ]) {
      const hash = `$argon2id$v=19$${parameters}$c29tZXNhbHQ$${tag}`;
      const started = Date.now();
      expect(await verifyPasswordHash(hash, "password"), parameters).toBe(
        false,
      );
      expect(Date.now() - started).toBeLessThan(1_000);
      expect(passwordHashNeedsUpgrade(hash), parameters).toBe(false);
    }
  });
});
