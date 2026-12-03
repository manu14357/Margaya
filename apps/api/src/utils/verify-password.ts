import { and, eq } from "drizzle-orm";
import db from "../database";
import { accountTable } from "../database/schema";
import {
  hashPassword,
  passwordHashNeedsUpgrade,
  verifyPasswordHash,
} from "./password-hash";

/**
 * Checks a password against an account's stored hash. A correct password
 * whose stored hash is an older, weaker form (password-hash.ts) is stored
 * again in the current form, so accounts move over as people sign in.
 */
export async function verifyPassword({
  hash,
  password,
}: {
  hash: string;
  password: string;
}): Promise<boolean> {
  if (!(await verifyPasswordHash(hash, password))) return false;
  if (passwordHashNeedsUpgrade(hash)) await upgradeStoredHash(hash, password);
  return true;
}

async function upgradeStoredHash(previous: string, password: string) {
  try {
    const next = await hashPassword(password);
    // The old hash carries its own random salt, so it names one account, and
    // nothing matches if the password was changed in the meantime.
    await db
      .update(accountTable)
      .set({ password: next })
      .where(
        and(
          eq(accountTable.providerId, "credential"),
          eq(accountTable.password, previous),
        ),
      );
  } catch (error) {
    // The password was right; signing in must not fail over the upgrade.
    console.error("Storing a stronger password hash failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
