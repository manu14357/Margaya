import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({
  updates: [] as Array<{ password: string }>,
  fail: false,
}));

vi.mock("../../../apps/api/src/database", () => ({
  default: {
    update: () => ({
      set: (values: { password: string }) => ({
        where: async () => {
          if (database.fail) throw new Error("connection lost");
          database.updates.push(values);
        },
      }),
    }),
  },
}));

const { hashPassword, verifyPasswordHash } = await import(
  "../../../apps/api/src/utils/password-hash"
);
const { verifyPassword } = await import(
  "../../../apps/api/src/utils/verify-password"
);

const PASSWORD = "correct horse battery staple";
const LEGACY_HASH =
  "$2b$10$xBNW9TyatKIKC894tFYZd.5lHaF5Ly.1qYUM8U/D6YME682R4fGkO";
// bcrypt at cost 10 of 72 times "a", then "X".
const LEGACY_LONG_HASH =
  "$2b$10$qXx9rzxnRN.adTa513NQYu5XCfIBhyXpWttbEhaZB2hBbAU27FjM2";
const LONG = "a".repeat(72);

beforeEach(() => {
  database.updates = [];
  database.fail = false;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("verifyPassword", () => {
  it("accepts an old bcrypt hash and stores the current form in its place", async () => {
    expect(
      await verifyPassword({ hash: LEGACY_HASH, password: PASSWORD }),
    ).toBe(true);
    expect(database.updates).toHaveLength(1);
    const stored = database.updates[0]?.password ?? "";
    expect(stored).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPasswordHash(stored, PASSWORD)).toBe(true);

    // The new hash is current: signing in again writes nothing.
    database.updates = [];
    expect(await verifyPassword({ hash: stored, password: PASSWORD })).toBe(
      true,
    );
    expect(database.updates).toEqual([]);
  });

  it("writes nothing for a wrong password", async () => {
    expect(
      await verifyPassword({ hash: LEGACY_HASH, password: "not the password" }),
    ).toBe(false);
    expect(database.updates).toEqual([]);
  });

  it("makes every byte of a long password count from the upgrade on", async () => {
    // bcrypt only ever saw the first 72 bytes, so this still signs in...
    expect(
      await verifyPassword({ hash: LEGACY_LONG_HASH, password: `${LONG}X` }),
    ).toBe(true);
    const stored = database.updates[0]?.password ?? "";
    // ...and the stored form now tells the endings apart.
    expect(await verifyPasswordHash(stored, `${LONG}X`)).toBe(true);
    expect(await verifyPasswordHash(stored, `${LONG}Y`)).toBe(false);
  });

  it("still signs in when the stronger hash can't be saved", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    database.fail = true;
    expect(
      await verifyPassword({ hash: LEGACY_HASH, password: PASSWORD }),
    ).toBe(true);
    expect(error).toHaveBeenCalled();
    // Nothing in the log gives the password or a hash away.
    expect(JSON.stringify(error.mock.calls)).not.toContain(PASSWORD);
    expect(JSON.stringify(error.mock.calls)).not.toContain("$2b$");
  });

  it("leaves a current hash alone", async () => {
    const hash = await hashPassword(PASSWORD);
    expect(await verifyPassword({ hash, password: PASSWORD })).toBe(true);
    expect(await verifyPassword({ hash, password: "nope" })).toBe(false);
    expect(database.updates).toEqual([]);
  });
});
