import { hashPassword, verifyPasswordHash } from "../utils/password-hash";

// A shared-device PIN: 6 to 8 digits, stored with the password hasher
// (Argon2id), and never logged. A PIN alone opens nothing: it works only on
// a device an admin enrolled, and only for its workspace.

export const PIN_MIN_LENGTH = 6;
export const PIN_MAX_LENGTH = 8;
const PIN_PATTERN = /^\d{6,8}$/;

export type PinProblem = "format" | "weak";

function isRun(pin: string, step: 1 | -1): boolean {
  for (let i = 1; i < pin.length; i += 1) {
    const previous = Number(pin[i - 1]);
    const current = Number(pin[i]);
    if ((previous + step + 10) % 10 !== current) return false;
  }
  return true;
}

/** Why a PIN can't be used, or null when it can. */
export function pinProblem(pin: string): PinProblem | null {
  if (!PIN_PATTERN.test(pin)) return "format";
  // One digit repeated, a run up or down ("123456", "987654"), or one pair
  // repeated ("121212"): the first codes anyone tries.
  if (/^(\d)\1+$/.test(pin)) return "weak";
  if (isRun(pin, 1) || isRun(pin, -1)) return "weak";
  if (/^(\d\d)\1+$/.test(pin)) return "weak";
  return null;
}

export function hashPin(pin: string): Promise<string> {
  return hashPassword(pin);
}

let decoy: Promise<string> | null = null;

/**
 * Checks a PIN against a stored hash. Without one (an unknown person, or
 * someone without a PIN) it checks a decoy instead, so the answer takes as
 * long either way.
 */
export async function verifyPin(
  storedHash: string | null | undefined,
  pin: string,
): Promise<boolean> {
  if (!storedHash) {
    decoy ??= hashPassword("decoy-pin-never-matches");
    await verifyPasswordHash(await decoy, pin);
    return false;
  }
  return verifyPasswordHash(storedHash, pin);
}
