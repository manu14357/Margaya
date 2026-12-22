import { createHash, randomBytes } from "node:crypto";
import {
  type AuthenticationResponseJSON,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import { and, eq, gt, like, lt } from "drizzle-orm";
import type { Executor } from "../approval-policy/service";
import db from "../database";
import { passkeyTable, verificationTable } from "../database/schema";
import { relyingParty } from "../utils/relying-party";

// Signing with a passkey instead of the password. The signer first asks for
// a challenge (passkeyChallenge), the browser has one of their passkeys sign
// it after checking the person (PIN, fingerprint or face), and
// checkSignature verifies the answer here. The challenge was issued to this
// person in this session less than five minutes ago; the passkey belongs to
// the person; the device confirmed the person. Unlike passkey sign-in, no
// session is opened. The relying party and origin are the ones passkey
// sign-in uses (utils/relying-party.ts).
//
// A step may be sent again with the same signature, for example after its
// warnings are acknowledged. So a verified answer is tied to the step it
// signed (kind, record and content): the very same answer for the very same
// step is accepted again until the challenge expires, and nothing else is.
// Storing the signature uses the challenge up (consumePasskeyChallenge); a
// wrong answer uses it up at once.

const PREFIX = "signature-passkey:";
export const PASSKEY_CHALLENGE_MS = 5 * 60 * 1000;
const PASSKEY_TIMEOUT_MS = 60 * 1000;

function clientUrl() {
  return process.env.MARGAYA_CLIENT_URL || "http://localhost:5173";
}

function owner(userId: string, sessionId: string) {
  return `${userId}:${sessionId}`;
}

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

/** The same answer, byte for byte. */
function answerHash(answer: PasskeyAnswer) {
  const { clientDataJSON, authenticatorData, signature } = answer.response;
  return sha256(
    `${answer.id}.${clientDataJSON}.${authenticatorData}.${signature}`,
  );
}

/** The person's passkeys, for the browser to pick from. */
export async function signerPasskeys(userId: string) {
  return db
    .select({
      credentialID: passkeyTable.credentialID,
      transports: passkeyTable.transports,
    })
    .from(passkeyTable)
    .where(eq(passkeyTable.userId, userId));
}

/**
 * WebAuthn options for one signature: a fresh challenge bound to the person
 * and session, their passkeys and user verification required. null when the
 * person has no passkey.
 */
export async function passkeyChallenge(input: {
  userId: string;
  sessionId: string;
}) {
  const keys = await signerPasskeys(input.userId);
  if (keys.length === 0) return null;
  const challenge = randomBytes(32).toString("base64url");
  const now = Date.now();
  await db.transaction(async (tx) => {
    // Old challenges nobody answered.
    await tx
      .delete(verificationTable)
      .where(
        and(
          like(verificationTable.identifier, `${PREFIX}%`),
          lt(verificationTable.expiresAt, new Date(now)),
        ),
      );
    await tx.insert(verificationTable).values({
      identifier: `${PREFIX}${challenge}`,
      value: owner(input.userId, input.sessionId),
      expiresAt: new Date(now + PASSKEY_CHALLENGE_MS),
    });
  });
  return {
    challenge,
    rpId: relyingParty(clientUrl()).rpID,
    timeout: PASSKEY_TIMEOUT_MS,
    userVerification: "required" as const,
    allowCredentials: keys.map((key) => ({
      id: key.credentialID,
      type: "public-key" as const,
      transports: key.transports
        ? key.transports.split(",").filter(Boolean)
        : undefined,
    })),
  };
}

/** The challenge the browser signed, read from its client data. */
export function challengeOf(clientDataJSON: string): string | null {
  try {
    const data = JSON.parse(
      Buffer.from(clientDataJSON, "base64url").toString("utf8"),
    ) as { challenge?: unknown; type?: unknown };
    return data.type === "webauthn.get" && typeof data.challenge === "string"
      ? data.challenge
      : null;
  } catch {
    return null;
  }
}

export type PasskeyAnswer = {
  id: string;
  rawId: string;
  type: "public-key";
  response: {
    clientDataJSON: string;
    authenticatorData: string;
    signature: string;
    userHandle?: string | null;
  };
  authenticatorAttachment?: string | null;
  clientExtensionResults?: Record<string, unknown>;
};

/**
 * Verifies the browser's answer for one step (`scope`: the step's kind,
 * record and content). Returns the challenge's key, for saveSignature to
 * use up, or null when the answer is not a fresh passkey signature of this
 * person in this session for this step.
 */
export async function verifyPasskeySignature(input: {
  userId: string;
  sessionId: string;
  answer: PasskeyAnswer;
  scope: string;
  /** The request's Origin header, when no client URL is configured. */
  requestOrigin?: string | null;
}): Promise<string | null> {
  const challenge = challengeOf(input.answer.response.clientDataJSON);
  if (!challenge) return null;
  const identifier = `${PREFIX}${challenge}`;
  const who = owner(input.userId, input.sessionId);
  const verified = `${who}|${sha256(input.scope)}|${answerHash(input.answer)}`;
  const [issued] = await db
    .select({ id: verificationTable.id, value: verificationTable.value })
    .from(verificationTable)
    .where(
      and(
        eq(verificationTable.identifier, identifier),
        gt(verificationTable.expiresAt, new Date()),
      ),
    )
    .limit(1);
  if (!issued) return null;
  // The same answer for the same step again: already verified.
  if (issued.value === verified) return identifier;
  // Fresh challenges only from here; anything else uses it up.
  const useUp = () =>
    db.delete(verificationTable).where(eq(verificationTable.id, issued.id));
  if (issued.value !== who) {
    await useUp();
    return null;
  }
  const [key] = await db
    .select()
    .from(passkeyTable)
    .where(
      and(
        eq(passkeyTable.userId, input.userId),
        eq(passkeyTable.credentialID, input.answer.id),
      ),
    )
    .limit(1);
  const { rpID, origin } = relyingParty(clientUrl());
  const expectedOrigin = origin ?? input.requestOrigin;
  if (!key || !expectedOrigin) {
    await useUp();
    return null;
  }
  try {
    const verification = await verifyAuthenticationResponse({
      response: {
        ...input.answer,
        authenticatorAttachment:
          input.answer.authenticatorAttachment === "platform" ||
          input.answer.authenticatorAttachment === "cross-platform"
            ? input.answer.authenticatorAttachment
            : undefined,
        response: {
          ...input.answer.response,
          userHandle: input.answer.response.userHandle ?? undefined,
        },
        clientExtensionResults: input.answer.clientExtensionResults ?? {},
      } as AuthenticationResponseJSON,
      expectedChallenge: challenge,
      expectedOrigin,
      expectedRPID: rpID,
      credential: {
        id: key.credentialID,
        publicKey: new Uint8Array(Buffer.from(key.publicKey, "base64")),
        counter: key.counter,
      },
      requireUserVerification: true,
    });
    if (
      !verification.verified ||
      !verification.authenticationInfo.userVerified
    ) {
      await useUp();
      return null;
    }
    // Only one request turns a fresh challenge into a verified one.
    const [claimed] = await db
      .update(verificationTable)
      .set({ value: verified })
      .where(
        and(
          eq(verificationTable.id, issued.id),
          eq(verificationTable.value, who),
        ),
      )
      .returning({ id: verificationTable.id });
    if (!claimed) return null;
    await db
      .update(passkeyTable)
      .set({ counter: verification.authenticationInfo.newCounter })
      .where(eq(passkeyTable.id, key.id));
    return identifier;
  } catch {
    await useUp();
    return null;
  }
}

/**
 * Uses a signing challenge up, in the transaction that stores the signature.
 * False when another request used it first (a double submit): that one's
 * signature stands, this one must not be stored.
 */
export async function consumePasskeyChallenge(
  identifier: string,
  executor: Executor = db,
): Promise<boolean> {
  const used = await executor
    .delete(verificationTable)
    .where(eq(verificationTable.identifier, identifier))
    .returning({ id: verificationTable.id });
  return used.length > 0;
}
