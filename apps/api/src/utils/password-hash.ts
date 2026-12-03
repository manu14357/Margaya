import * as nodeCrypto from "node:crypto";
import bcrypt from "bcryptjs";

// How a password is stored in account.password, and how the older stored
// forms keep working.
//
// New and changed passwords use Argon2id from node:crypto (Node.js 24.7 or
// newer), so there is no native package to build. The parameters are the
// OWASP Password Storage minimum that favours memory: 19 MiB, 2 passes,
// 1 lane, with a 16-byte salt and a 32-byte tag. The work runs on libuv's
// thread pool, off the event loop. It is stored in the standard PHC text
// form, "$argon2id$v=19$m=19456,t=2,p=1$<salt>$<tag>", which carries its own
// parameters: raising them later keeps every stored hash verifiable.
//
// A Node.js without Argon2 (24.0 to 24.6, or one built on an OpenSSL older
// than 3.2) stores bcrypt at cost 12 over the base64 SHA-256 of the
// password, "$bcrypt-sha256$2b$12$...". The digest step is there because
// bcrypt ignores everything after 72 bytes.
//
// Older rows hold plain bcrypt at cost 10 ("$2b$10$..."). They are checked
// exactly as before, including bcrypt's 72-byte cut, and replaced with the
// current form the next time the password is entered correctly
// (verify-password.ts).

export const ARGON2_MEMORY_KIB = 19_456;
export const ARGON2_PASSES = 2;
export const ARGON2_PARALLELISM = 1;
const ARGON2_SALT_BYTES = 16;
const ARGON2_TAG_BYTES = 32;

export const BCRYPT_SHA256_COST = 12;
const BCRYPT_SHA256_PREFIX = "$bcrypt-sha256$";

// Each Argon2id run holds 19 MiB and one of libuv's four pool threads, which
// file and DNS work share. Two at a time keeps half the pool free and the
// memory bounded however many sign-ins arrive at once; the rest queue.
const MAX_CONCURRENT_ARGON2 = 2;
let running = 0;
const waiting: Array<() => void> = [];

async function withArgon2Slot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT_ARGON2) {
    // The finishing run hands its slot over, so `running` stays as it is.
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else {
    running += 1;
  }
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

type Argon2Parameters = {
  memory: number;
  passes: number;
  parallelism: number;
  salt: Buffer;
  tag: Buffer;
};

let argon2Works: boolean | undefined;

/**
 * Whether this Node.js can compute Argon2. Tried once with the smallest
 * input, because a build on an older OpenSSL has the function and still
 * can't run it.
 */
export function argon2Available(): boolean {
  if (argon2Works === undefined) {
    try {
      argon2Works =
        typeof nodeCrypto.argon2 === "function" &&
        nodeCrypto.argon2Sync("argon2id", {
          message: Buffer.alloc(1),
          nonce: Buffer.alloc(8),
          parallelism: 1,
          tagLength: 4,
          memory: 8,
          passes: 1,
        }).length === 4;
    } catch {
      argon2Works = false;
    }
  }
  return argon2Works;
}

function argon2id(
  password: string,
  { memory, passes, parallelism, salt }: Omit<Argon2Parameters, "tag">,
  tagLength: number,
): Promise<Buffer> {
  return withArgon2Slot(
    () =>
      new Promise<Buffer>((resolve, reject) => {
        nodeCrypto.argon2(
          "argon2id",
          {
            message: Buffer.from(password, "utf8"),
            nonce: salt,
            memory,
            passes,
            parallelism,
            tagLength,
          },
          (error, tag) => (error ? reject(error) : resolve(tag)),
        );
      }),
  );
}

/** PHC strings use base64 without padding. */
function phcBase64(bytes: Buffer): string {
  return bytes.toString("base64").replace(/=+$/, "");
}

const ARGON2ID_PHC =
  /^\$argon2id\$v=19\$m=(\d{1,7}),t=(\d{1,2}),p=(\d{1,2})\$([A-Za-z0-9+/]{11,86})\$([A-Za-z0-9+/]{22,86})$/;

// Ceilings for parameters read back from a stored hash, so a row that was
// tampered with can't make one check take gigabytes or minutes.
const ARGON2_MAX_MEMORY_KIB = 262_144;
const ARGON2_MAX_PASSES = 10;
const ARGON2_MAX_PARALLELISM = 4;

function parseArgon2id(hash: string): Argon2Parameters | null {
  const match = ARGON2ID_PHC.exec(hash);
  if (!match) return null;
  const [, memory, passes, parallelism, salt = "", tag = ""] = match;
  const parsed = {
    memory: Number(memory),
    passes: Number(passes),
    parallelism: Number(parallelism),
    salt: Buffer.from(salt, "base64"),
    tag: Buffer.from(tag, "base64"),
  };
  const valid =
    parsed.parallelism >= 1 &&
    parsed.parallelism <= ARGON2_MAX_PARALLELISM &&
    parsed.passes >= 1 &&
    parsed.passes <= ARGON2_MAX_PASSES &&
    // Argon2 needs at least 8 blocks of memory per lane.
    parsed.memory >= 8 * parsed.parallelism &&
    parsed.memory <= ARGON2_MAX_MEMORY_KIB;
  return valid ? parsed : null;
}

/** What bcrypt hashes in the fallback form: 44 characters, whatever the length. */
function sha256Base64(password: string): string {
  return nodeCrypto
    .createHash("sha256")
    .update(password, "utf8")
    .digest("base64");
}

function isLegacyBcrypt(hash: string): boolean {
  return /^\$2[aby]\$\d{2}\$/.test(hash);
}

let warnedBcryptFallback = false;

/** The hash to store for a new or changed password. */
export async function hashPassword(password: string): Promise<string> {
  if (!argon2Available()) {
    if (!warnedBcryptFallback) {
      warnedBcryptFallback = true;
      console.warn(
        "Passwords are stored with bcrypt because this Node.js has no Argon2 support. Run Margaya on Node.js 24.7 or newer to store them with Argon2id.",
      );
    }
    const inner = await bcrypt.hash(sha256Base64(password), BCRYPT_SHA256_COST);
    return `${BCRYPT_SHA256_PREFIX}${inner.slice(1)}`;
  }
  const parameters = {
    memory: ARGON2_MEMORY_KIB,
    passes: ARGON2_PASSES,
    parallelism: ARGON2_PARALLELISM,
    salt: nodeCrypto.randomBytes(ARGON2_SALT_BYTES),
  };
  const tag = await argon2id(password, parameters, ARGON2_TAG_BYTES);
  return `$argon2id$v=19$m=${parameters.memory},t=${parameters.passes},p=${parameters.parallelism}$${phcBase64(parameters.salt)}$${phcBase64(tag)}`;
}

let warnedNoArgon2 = false;

/**
 * Whether the password matches a stored hash in any form this server has
 * ever written. Never throws: a hash it can't read is a mismatch.
 */
export async function verifyPasswordHash(
  hash: string,
  password: string,
): Promise<boolean> {
  try {
    if (hash.startsWith("$argon2id$")) {
      const stored = parseArgon2id(hash);
      if (!stored) return false;
      if (!argon2Available()) {
        if (!warnedNoArgon2) {
          warnedNoArgon2 = true;
          console.error(
            "A password stored with Argon2id can't be checked: this Node.js has no Argon2 support. Run Margaya on Node.js 24.7 or newer.",
          );
        }
        return false;
      }
      const tag = await argon2id(password, stored, stored.tag.length);
      return nodeCrypto.timingSafeEqual(tag, stored.tag);
    }
    if (hash.startsWith(BCRYPT_SHA256_PREFIX)) {
      const inner = `$${hash.slice(BCRYPT_SHA256_PREFIX.length)}`;
      return await bcrypt.compare(sha256Base64(password), inner);
    }
    if (isLegacyBcrypt(hash)) return await bcrypt.compare(password, hash);
    return false;
  } catch {
    return false;
  }
}

/**
 * Whether a stored hash is weaker than what hashPassword() writes on this
 * server, and so should be replaced once the password is known.
 */
export function passwordHashNeedsUpgrade(hash: string): boolean {
  if (hash.startsWith("$argon2id$")) {
    const stored = parseArgon2id(hash);
    // Unreadable here (or by this Node.js): nothing to replace it with.
    if (!stored || !argon2Available()) return false;
    return (
      stored.memory < ARGON2_MEMORY_KIB ||
      stored.passes < ARGON2_PASSES ||
      stored.tag.length < ARGON2_TAG_BYTES
    );
  }
  if (hash.startsWith(BCRYPT_SHA256_PREFIX)) {
    if (argon2Available()) return true;
    const cost = Number(hash.slice(BCRYPT_SHA256_PREFIX.length).split("$")[1]);
    return !(cost >= BCRYPT_SHA256_COST);
  }
  return isLegacyBcrypt(hash);
}
