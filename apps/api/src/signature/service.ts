import { createHash } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { Executor } from "../approval-policy/service";
import db from "../database";
import {
  accountTable,
  recordSignatureTable,
  type SignatureMeaning,
  userSignatureImageTable,
  userTable,
  workspaceSignatureSettingsTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { isMcpOAuthToken } from "../utils/mcp-oauth-token";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import { verifyPassword } from "../utils/verify-password";
import {
  isSignatureKind,
  SIGNATURE_KIND_KEYS,
  type SignatureKind,
} from "./kinds";
import { consumePasskeyChallenge, verifyPasskeySignature } from "./passkey";
import type { SignatureBody } from "./schema";

// Electronic signatures. A route that takes a signing step calls
// requireSignature() with the record and what its signature covers:
//
//   const signature = await requireSignature(c, {
//     workspaceId, kind: "supplier_bill",
//     recordType: "supplier_bill", recordId: bill.id,
//     content: billSnapshot,            // what the hash covers
//     signature: body.signature,        // signatureBodySchema, optional
//     meanings: ["approved"],           // allowed meanings (all when left out)
//     tx,                               // optional: sign in your transaction
//   });
//
// While the workspace does not ask signatures for the kind it returns null
// and records nothing. Otherwise it asks the signer's password again, or a
// fresh passkey answer (passkey.ts), five tries a minute; refuses API keys
// and connections (a signature is a person's); stores who signed, how, when,
// the meaning and a SHA-256 of `content`, and returns the row. Refusals are
// JSON bodies with a code: 400 SIGNATURE_REQUIRED, 400 SIGNATURE_MEANING,
// 400 SIGNATURE_NO_PASSWORD, 403 SIGNATURE_SESSION_REQUIRED,
// 403 SIGNATURE_INVALID, 403 SIGNATURE_PASSKEY_INVALID, 429 when too often.
//
// Flows that want to refuse before they start split it in two:
// checkSignature() before the action (verifies, writes nothing), then
// saveSignature(pending, tx, content) in the action's transaction, so the
// step and its signature are stored together and the hash covers the rows
// the transaction locked.

export type SignatureRecord = typeof recordSignatureTable.$inferSelect;

export type SignatureRequest = {
  workspaceId: string;
  kind: SignatureKind;
  recordType: string;
  recordId: string;
  /** What the signature covers; hashed as canonical JSON. */
  content: unknown;
  signature: SignatureBody | null | undefined;
  /** The meanings this step allows; every meaning when left out. */
  meanings?: readonly SignatureMeaning[];
  tx?: Executor;
};

/** A verified signature that is not stored yet (checkSignature). */
export type PendingSignature = {
  workspaceId: string;
  kind: SignatureKind;
  recordType: string;
  recordId: string;
  meaning: SignatureMeaning;
  userId: string;
  signerName: string;
  signerEmail: string | null;
  method: "password" | "passkey";
  contentHash: string;
  comment: string | null;
  /** The passkey challenge to use up once the signature is stored. */
  passkeyChallenge?: string;
};

export const signatureLimiter = createRateLimiter({
  name: "signature-password",
  windowSeconds: 60,
  max: 5,
});

function refusal(status: 400 | 403, code: string, message: string) {
  return new HTTPException(status, {
    res: new Response(JSON.stringify({ code, message }), {
      status,
      headers: { "content-type": "application/json" },
    }),
  });
}

/** Canonical JSON: object keys sorted, dates as ISO text, undefined left out. */
export function canonicalJson(value: unknown): string {
  const normalise = (input: unknown): unknown => {
    if (input instanceof Date) return input.toISOString();
    if (Array.isArray(input)) return input.map(normalise);
    if (input && typeof input === "object") {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(input).sort()) {
        const entry = (input as Record<string, unknown>)[key];
        if (entry !== undefined) out[key] = normalise(entry);
      }
      return out;
    }
    if (typeof input === "bigint") return input.toString();
    return input === undefined ? null : input;
  };
  return JSON.stringify(normalise(value));
}

/** SHA-256 (hex) of the canonical JSON of `content`. */
export function contentHash(content: unknown): string {
  return createHash("sha256").update(canonicalJson(content)).digest("hex");
}

/** The kinds the workspace asks signatures for. */
export async function requiredKinds(
  workspaceId: string,
  executor: Pick<Executor, "select"> = db,
): Promise<SignatureKind[]> {
  const [row] = await executor
    .select({ kinds: workspaceSignatureSettingsTable.kinds })
    .from(workspaceSignatureSettingsTable)
    .where(eq(workspaceSignatureSettingsTable.workspaceId, workspaceId))
    .limit(1);
  return (row?.kinds ?? []).filter(isSignatureKind);
}

/** Whether the workspace asks a signature for `kind`. */
export async function isSignatureRequired(
  workspaceId: string,
  kind: SignatureKind,
): Promise<boolean> {
  return (await requiredKinds(workspaceId)).includes(kind);
}

/**
 * Verifies a signing step without storing it: null when the workspace does
 * not ask one for the kind. Throws the refusals listed above.
 */
export async function checkSignature(
  c: Context,
  input: Omit<SignatureRequest, "tx">,
): Promise<PendingSignature | null> {
  if (!(await isSignatureRequired(input.workspaceId, input.kind))) return null;
  const body = input.signature;
  if (!body) {
    throw refusal(
      400,
      "SIGNATURE_REQUIRED",
      "This step needs your electronic signature.",
    );
  }
  if (input.meanings && !input.meanings.includes(body.meaning)) {
    throw refusal(
      400,
      "SIGNATURE_MEANING",
      `This step is signed as ${input.meanings.join(" or ")}.`,
    );
  }
  const session = c.get("session") as
    | { token?: string; impersonatedBy?: string | null }
    | null
    | undefined;
  const user = c.get("user") as
    | { id: string; name?: string | null; email?: string | null }
    | null
    | undefined;
  // An admin acting as someone else never signs in their name.
  if (
    c.get("apiKey") ||
    !session ||
    !user ||
    isMcpOAuthToken(session.token) ||
    session.impersonatedBy
  ) {
    throw refusal(
      403,
      "SIGNATURE_SESSION_REQUIRED",
      "Only a signed-in person can sign. API keys and connections can't.",
    );
  }
  await enforceRateLimits([[signatureLimiter, user.id]]);
  const method = body.passkey ? "passkey" : "password";
  const hash = contentHash(input.content);
  let passkeyChallenge: string | undefined;
  if (body.passkey) {
    const sessionId = (session as { id?: string }).id;
    passkeyChallenge =
      (sessionId &&
        (await verifyPasskeySignature({
          userId: user.id,
          sessionId,
          answer: body.passkey,
          scope: canonicalJson([
            input.workspaceId,
            input.kind,
            input.recordType,
            input.recordId,
            hash,
            body.meaning,
            body.comment?.trim() || null,
          ]),
          requestOrigin: c.req.header("origin") ?? null,
        }))) ||
      undefined;
    if (!passkeyChallenge) {
      throw refusal(
        403,
        "SIGNATURE_PASSKEY_INVALID",
        "That passkey couldn't confirm it's you. Nothing was signed.",
      );
    }
  } else {
    await checkPassword(user.id, body.password ?? "");
  }
  const [person] = await db
    .select({ name: userTable.name, email: userTable.email })
    .from(userTable)
    .where(eq(userTable.id, user.id))
    .limit(1);
  return {
    workspaceId: input.workspaceId,
    kind: input.kind,
    recordType: input.recordType,
    recordId: input.recordId,
    meaning: body.meaning,
    userId: user.id,
    signerName: person?.name || user.name || person?.email || user.id,
    signerEmail: person?.email ?? user.email ?? null,
    method,
    contentHash: hash,
    comment: body.comment?.trim() || null,
    ...(passkeyChallenge ? { passkeyChallenge } : {}),
  };
}

/** The signer's password again; refusals as in checkSignature. */
async function checkPassword(userId: string, password: string) {
  const [credential] = await db
    .select({ password: accountTable.password })
    .from(accountTable)
    .where(
      and(
        eq(accountTable.userId, userId),
        eq(accountTable.providerId, "credential"),
      ),
    )
    .limit(1);
  if (!credential?.password) {
    throw refusal(
      400,
      "SIGNATURE_NO_PASSWORD",
      "Your account has no password. Set one in Settings → Security to sign.",
    );
  }
  if (!(await verifyPassword({ hash: credential.password, password }))) {
    throw refusal(403, "SIGNATURE_INVALID", "That password isn't right.");
  }
}

/**
 * Stores a verified signature and tells the record's readers. `content`
 * replaces what checkSignature() hashed, for callers that read the record
 * again under their lock.
 */
export async function saveSignature(
  pending: PendingSignature,
  executor: Executor = db,
  content?: unknown,
): Promise<SignatureRecord> {
  const { passkeyChallenge, ...values } = pending;
  // Before the insert, so a second request with the same answer waits on
  // the first one's row lock, then finds nothing to use and stores nothing.
  if (
    passkeyChallenge &&
    !(await consumePasskeyChallenge(passkeyChallenge, executor))
  ) {
    throw refusal(
      403,
      "SIGNATURE_PASSKEY_INVALID",
      "That passkey answer was already used. Nothing was signed.",
    );
  }
  const [row] = await executor
    .insert(recordSignatureTable)
    .values({
      ...values,
      ...(content === undefined ? {} : { contentHash: contentHash(content) }),
    })
    .returning();
  if (!row) throw new Error("Failed to store the signature");
  if (executor === db) announceSigned(row);
  else void announceOnceCommitted(row);
  return row;
}

const COMMIT_CHECKS_MS = [50, 250, 1_000, 4_000];

/** A signature in a caller's transaction: told once it is really stored. */
async function announceOnceCommitted(row: SignatureRecord) {
  try {
    for (const delay of COMMIT_CHECKS_MS) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      const [stored] = await db
        .select({ id: recordSignatureTable.id })
        .from(recordSignatureTable)
        .where(eq(recordSignatureTable.id, row.id))
        .limit(1);
      if (stored) return announceSigned(row);
    }
  } catch (error) {
    console.error("Could not announce a signature", error);
  }
}

function announceSigned(row: SignatureRecord) {
  void publishEvent("signature.signed", {
    workspaceId: row.workspaceId,
    signatureId: row.id,
    kind: row.kind,
    recordType: row.recordType,
    recordId: row.recordId,
    meaning: row.meaning,
    userId: row.userId,
  });
}

/**
 * The one signing step for every record kind: null when the workspace does
 * not ask one, else the stored signature (see the top of this file).
 */
export async function requireSignature(
  c: Context,
  input: SignatureRequest,
): Promise<SignatureRecord | null> {
  const pending = await checkSignature(c, input);
  if (!pending) return null;
  return saveSignature(pending, input.tx ?? db);
}

/**
 * The two halves for a service function that signs inside its own
 * transaction: `check(content)` before anything changes (null work when the
 * workspace asks no signature), `save(tx, content)` in the step's
 * transaction with what it finally covers.
 */
export function signingStep(
  c: Context,
  input: Omit<SignatureRequest, "tx" | "content">,
) {
  let pending: PendingSignature | null = null;
  return {
    check: async (content: unknown) => {
      pending = await checkSignature(c, { ...input, content });
    },
    save: async (tx: Executor, content: unknown) => {
      if (pending) await saveSignature(pending, tx, content);
    },
  };
}

export type SigningStep = ReturnType<typeof signingStep>;

/** A record's signatures, oldest first. */
export async function listSignatures(
  workspaceId: string,
  recordType: string,
  recordId: string,
): Promise<SignatureRecord[]> {
  return db
    .select()
    .from(recordSignatureTable)
    .where(
      and(
        eq(recordSignatureTable.workspaceId, workspaceId),
        eq(recordSignatureTable.recordType, recordType),
        eq(recordSignatureTable.recordId, recordId),
      ),
    )
    .orderBy(asc(recordSignatureTable.signedAt), asc(recordSignatureTable.id));
}

export async function loadSignatureSettings(workspaceId: string) {
  const [row] = await db
    .select()
    .from(workspaceSignatureSettingsTable)
    .where(eq(workspaceSignatureSettingsTable.workspaceId, workspaceId))
    .limit(1);
  const required = new Set((row?.kinds ?? []).filter(isSignatureKind));
  return { required, updatedAt: row?.updatedAt ?? null };
}

export async function saveSignatureSettings(input: {
  workspaceId: string;
  userId: string;
  kinds: readonly string[];
}) {
  const kinds = SIGNATURE_KIND_KEYS.filter((kind) =>
    input.kinds.includes(kind),
  );
  const before = await requiredKinds(input.workspaceId);
  await db
    .insert(workspaceSignatureSettingsTable)
    .values({ workspaceId: input.workspaceId, kinds, updatedBy: input.userId })
    .onConflictDoUpdate({
      target: workspaceSignatureSettingsTable.workspaceId,
      set: { kinds, updatedBy: input.userId, updatedAt: new Date() },
    });
  void publishEvent("signature.settings_updated", {
    workspaceId: input.workspaceId,
    userId: input.userId,
    turnedOn: kinds.filter((kind) => !before.includes(kind)),
    turnedOff: before.filter((kind) => !kinds.includes(kind)),
  });
}

// --- A person's signature picture --------------------------------------------

export async function loadSignatureImage(userId: string) {
  const [row] = await db
    .select()
    .from(userSignatureImageTable)
    .where(eq(userSignatureImageTable.userId, userId))
    .limit(1);
  return row ?? null;
}

/** The pictures of these people, for printing. Missing ones are left out. */
export async function signatureImages(
  userIds: readonly string[],
): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  for (const userId of new Set(userIds)) {
    const row = await loadSignatureImage(userId);
    if (row) out.set(userId, new Uint8Array(row.data));
  }
  return out;
}

export async function saveSignatureImage(input: {
  userId: string;
  mimeType: "image/png" | "image/jpeg";
  bytes: Buffer;
}) {
  await db
    .insert(userSignatureImageTable)
    .values({
      userId: input.userId,
      mimeType: input.mimeType,
      size: input.bytes.length,
      data: input.bytes,
    })
    .onConflictDoUpdate({
      target: userSignatureImageTable.userId,
      set: {
        mimeType: input.mimeType,
        size: input.bytes.length,
        data: input.bytes,
        updatedAt: new Date(),
      },
    });
}

export async function deleteSignatureImage(userId: string) {
  await db
    .delete(userSignatureImageTable)
    .where(eq(userSignatureImageTable.userId, userId));
}
