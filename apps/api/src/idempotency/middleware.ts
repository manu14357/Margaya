import { createHash } from "node:crypto";
import { and, eq, lt, sql } from "drizzle-orm";
import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { idempotencyKeyTable } from "../database/schema";

// `Idempotency-Key` for the writes the web app's offline outbox replays
// (apps/web/src/lib/offline-tasks/executors.ts). A queued change is sent
// with a random key; the first successful answer is kept for a day and
// returned again for the same key instead of running the write twice.
//
// Only routes that list `idempotent()` as their LAST route middleware honour
// the header: task create, task status, label create, comment create (both
// routes), attachment finalize and inspection start, answer and complete.
// Everywhere else the header is ignored: the request runs normally and
// nothing is stored. Never add it to a route whose answer carries a secret
// shown once (API keys, webhook secrets, feed URLs, tokens, setup codes):
// the answer is stored as plain text.
//
// - Being route middleware, it runs after authentication and the route's
//   own access and permission checks, so a replay is answered only to a
//   caller who may still make the request: someone removed from the
//   workspace, or a narrower key, gets that route's 403/404 instead.
// - Keys belong to one credential of one user: a session (any of the
//   person's own sessions, so a replay after signing in again still
//   matches), one API key, one MCP grant or one shared-device session.
//   The same key from another credential is unrelated.
// - A key is bound to the method, path, query and body it was first used
//   with; reusing it for another request is refused (422).
// - While the first request runs, a second one with the key gets 409, so
//   two tabs replaying the same change cannot both run it.
// - Only 2xx JSON or text answers up to `maxBodyBytes` are kept. A refused
//   write (403, 404, 409 from an approval gate or lock) keeps nothing, so
//   the same key can be retried once the cause is fixed.
// - A user keeps at most `maxKeysPerUser` answers; the oldest give way.
// - Replays carry `Idempotent-Replayed: true`.

export const IDEMPOTENCY_HEADER = "Idempotency-Key";
export const IDEMPOTENT_REPLAYED_HEADER = "Idempotent-Replayed";

const KEY_PATTERN = /^[A-Za-z0-9_.:-]{8,200}$/;

export const IDEMPOTENCY_LIMITS = {
  /** How long an answer is kept. */
  ttlMs: 24 * 60 * 60 * 1000,
  /**
   * A first request still unanswered after this long died with its process
   * (a restart mid-request): a retry may run it again.
   */
  abandonedAfterMs: 2 * 60 * 1000,
  /** Larger answers are not kept (the key then guards nothing). */
  maxBodyBytes: 512 * 1024,
  /** Kept answers per user; past it the oldest are dropped. */
  maxKeysPerUser: 500,
  /** Expired keys are swept at most this often per process. */
  sweepEveryMs: 10 * 60 * 1000,
};

let lastSweepAt = 0;

function sweepExpired(now: Date) {
  if (now.getTime() - lastSweepAt < IDEMPOTENCY_LIMITS.sweepEveryMs) return;
  lastSweepAt = now.getTime();
  void db
    .delete(idempotencyKeyTable)
    .where(lt(idempotencyKeyTable.expiresAt, now))
    .catch((error: unknown) => {
      console.warn("Idempotency key sweep failed:", error);
    });
}

type RequestCredential = {
  id?: string;
  mcpGrantId?: string;
  sharedDevice?: unknown;
};

/**
 * Which credential of the user sent the request, or null when it has no
 * stable identity (the header is then ignored).
 */
export function idempotencyCredentialOf(c: Context): string | null {
  const apiKey = c.get("apiKey") as RequestCredential | null | undefined;
  const session = c.get("session") as { id?: string } | null | undefined;
  if (!apiKey) return session ? "session" : null;
  if (apiKey.id) return `key:${apiKey.id}`;
  if (apiKey.mcpGrantId) return `mcp:${apiKey.mcpGrantId}`;
  if (apiKey.sharedDevice && session?.id) return `device:${session.id}`;
  return null;
}

/** The stored key: the client's key within the credential's namespace. */
export function storedIdempotencyKey(credential: string, key: string) {
  return `${credential} ${key}`;
}

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function keyCondition(userId: string, key: string) {
  return and(
    eq(idempotencyKeyTable.userId, userId),
    eq(idempotencyKeyTable.key, key),
  );
}

async function claim(
  userId: string,
  key: string,
  fingerprint: string,
  now: Date,
) {
  const [claimed] = await db
    .insert(idempotencyKeyTable)
    .values({
      userId,
      key,
      fingerprint,
      createdAt: now,
      expiresAt: new Date(now.getTime() + IDEMPOTENCY_LIMITS.ttlMs),
    })
    .onConflictDoNothing()
    .returning({ key: idempotencyKeyTable.key });
  return Boolean(claimed);
}

/** Forgets a key whose request kept no answer, so a retry runs it. */
async function release(userId: string, key: string) {
  await db
    .delete(idempotencyKeyTable)
    .where(
      and(
        keyCondition(userId, key),
        sql`${idempotencyKeyTable.responseStatus} is null`,
      ),
    );
}

/** Keeps a user under `maxKeysPerUser` by dropping the oldest answers. */
async function makeRoom(userId: string) {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(idempotencyKeyTable)
    .where(eq(idempotencyKeyTable.userId, userId));
  const excess = (row?.count ?? 0) - IDEMPOTENCY_LIMITS.maxKeysPerUser;
  if (excess <= 0) return;
  await db.execute(sql`
    delete from ${idempotencyKeyTable}
    where ${idempotencyKeyTable.userId} = ${userId}
      and ${idempotencyKeyTable.key} in (
        select ${idempotencyKeyTable.key} from ${idempotencyKeyTable}
        where ${idempotencyKeyTable.userId} = ${userId}
          and ${idempotencyKeyTable.responseStatus} is not null
        order by ${idempotencyKeyTable.createdAt} asc
        limit ${excess}
      )
  `);
}

function isStorable(response: Response) {
  if (response.status < 200 || response.status >= 300) return false;
  const type = response.headers.get("content-type") ?? "";
  // Streams (server-sent events) and files are not kept.
  return type.includes("application/json") || type.startsWith("text/plain");
}

/** The answer's text, or null past `maxBodyBytes` (read no further). */
async function readBoundedBody(response: Response) {
  const limit = IDEMPOTENCY_LIMITS.maxBodyBytes;
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) return null;
  const body = response.clone().body;
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Route middleware: put it last in `createRoute({ middleware })`, after the
 * route's access and permission checks. See the notes at the top.
 */
export function idempotent() {
  return async (c: Context, next: Next) => {
    const clientKey = c.req.header(IDEMPOTENCY_HEADER);
    if (clientKey === undefined) return next();
    const userId = c.get("userId") as string | undefined;
    const credential = idempotencyCredentialOf(c);
    if (!userId || !credential) return next();
    if (!KEY_PATTERN.test(clientKey)) {
      throw new HTTPException(400, {
        message:
          "Idempotency-Key must be 8 to 200 letters, digits, '-', '_', '.' or ':'.",
      });
    }

    const key = storedIdempotencyKey(credential, clientKey);
    // Read through Hono's body cache, so the validator can read it again.
    const body = await c.req.text();
    const fingerprint = `${c.req.method} ${c.req.path}${new URL(c.req.url).search} ${sha256(body)}`;
    const now = new Date();
    sweepExpired(now);

    if (!(await claim(userId, key, fingerprint, now))) {
      const [existing] = await db
        .select()
        .from(idempotencyKeyTable)
        .where(keyCondition(userId, key));
      const expired = existing && existing.expiresAt <= now;
      const abandoned =
        existing &&
        existing.responseStatus === null &&
        now.getTime() - existing.createdAt.getTime() >
          IDEMPOTENCY_LIMITS.abandonedAfterMs;
      if (!existing || expired || abandoned) {
        // Gone in between, expired, or left behind by a crash: start over.
        if (existing) {
          await db.delete(idempotencyKeyTable).where(
            and(
              keyCondition(userId, key),
              // Not a row another request claimed meanwhile. The database
              // keeps microseconds, JavaScript dates only milliseconds.
              lt(
                idempotencyKeyTable.createdAt,
                new Date(existing.createdAt.getTime() + 1),
              ),
            ),
          );
        }
        if (!(await claim(userId, key, fingerprint, now))) {
          throw new HTTPException(409, {
            message:
              "A request with this Idempotency-Key is still being processed.",
          });
        }
      } else if (existing.responseStatus === null) {
        throw new HTTPException(409, {
          res: new Response(
            "A request with this Idempotency-Key is still being processed.",
            { status: 409, headers: { "Retry-After": "2" } },
          ),
        });
      } else if (existing.fingerprint !== fingerprint) {
        throw new HTTPException(422, {
          message: "This Idempotency-Key was already used for another request.",
        });
      } else {
        return new Response(existing.responseBody, {
          status: existing.responseStatus,
          headers: {
            "content-type": existing.responseType ?? "application/json",
            [IDEMPOTENT_REPLAYED_HEADER]: "true",
          },
        });
      }
    }

    try {
      await next();
    } catch (error) {
      await release(userId, key).catch(() => undefined);
      throw error;
    }

    const response = c.res;
    const answer = isStorable(response)
      ? await readBoundedBody(response).catch(() => null)
      : null;
    if (answer === null) {
      await release(userId, key).catch(() => undefined);
      return;
    }
    try {
      await makeRoom(userId);
      await db
        .update(idempotencyKeyTable)
        .set({
          responseStatus: response.status,
          responseBody: answer,
          responseType: response.headers.get("content-type"),
        })
        .where(keyCondition(userId, key));
    } catch (error) {
      // The write itself succeeded; only its replay protection is lost.
      console.warn("Could not keep an idempotent answer:", error);
      await release(userId, key).catch(() => undefined);
    }
  };
}
