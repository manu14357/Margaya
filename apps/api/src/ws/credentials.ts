import { and, eq, exists, gt, inArray, isNull, or, sql } from "drizzle-orm";
import type { Context } from "hono";
import db from "../database";
import { apikeyTable, sessionTable, userTable } from "../database/schema";
import { publishEvent } from "../events";

// The project and user sockets authenticate once, when they open. This is
// what they authenticated with, kept on the connection so it can be read
// again later (ws/index.ts): a socket must not outlive its session or key.

/** What a socket's handshake accepted: a session, or an API key. */
export type SocketCredential = {
  userId: string;
  sessionId: string | null;
  apiKeyId: string | null;
};

/**
 * Close code for a socket whose session or key no longer holds. Clients
 * read their session again and reconnect only if they are still signed in.
 * The reason sent with it never says what ended.
 */
export const CREDENTIAL_ENDED_CLOSE_CODE = 4401;
export const CREDENTIAL_ENDED_REASON = "Unauthorized";

/** The credential of a request that authenticateApiRequest accepted. */
export function socketCredentialOf(c: Context): SocketCredential {
  const apiKey = c.get("apiKey") as { id?: string } | null | undefined;
  const session = c.get("session") as { id?: string } | null | undefined;
  return {
    userId: c.get("userId"),
    sessionId: apiKey?.id ? null : (session?.id ?? null),
    apiKeyId: apiKey?.id ?? null,
  };
}

const CHUNK = 500;

function chunks<T>(values: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < values.length; i += CHUNK) {
    out.push(values.slice(i, i + CHUNK));
  }
  return out;
}

const credentialKey = (kind: "s" | "k", id: string, userId: string) =>
  `${kind}:${id}:${userId}`;

/**
 * Tells which of the credentials the handshake would still accept: a session
 * row that has not expired, or an enabled, unexpired API key whose owner is
 * not banned (the rules of Better Auth's getSession and of verifyApiKey).
 * Two queries however many sockets ask.
 */
export async function liveCredentialCheck(
  credentials: readonly SocketCredential[],
): Promise<(credential: SocketCredential | undefined) => boolean> {
  const now = new Date();
  const sessionIds = new Set<string>();
  const keyIds = new Set<string>();
  for (const credential of credentials) {
    if (credential.apiKeyId) keyIds.add(credential.apiKeyId);
    else if (credential.sessionId) sessionIds.add(credential.sessionId);
  }

  const live = new Set<string>();
  for (const ids of chunks([...sessionIds])) {
    const rows = await db
      .select({ id: sessionTable.id, userId: sessionTable.userId })
      .from(sessionTable)
      .where(
        and(inArray(sessionTable.id, ids), gt(sessionTable.expiresAt, now)),
      );
    for (const row of rows) live.add(credentialKey("s", row.id, row.userId));
  }
  const owner = sql<string>`coalesce(${apikeyTable.referenceId}, ${apikeyTable.userId})`;
  for (const ids of chunks([...keyIds])) {
    const rows = await db
      .select({ id: apikeyTable.id, userId: owner })
      .from(apikeyTable)
      .where(
        and(
          inArray(apikeyTable.id, ids),
          eq(apikeyTable.enabled, true),
          or(isNull(apikeyTable.expiresAt), gt(apikeyTable.expiresAt, now)),
          exists(
            db
              .select({ id: userTable.id })
              .from(userTable)
              .where(
                and(
                  eq(userTable.id, owner),
                  sql`(${userTable.banned} is not true or (${userTable.banExpires} is not null and ${userTable.banExpires} <= now()))`,
                ),
              ),
          ),
        ),
      );
    for (const row of rows) live.add(credentialKey("k", row.id, row.userId));
  }

  return (credential) => {
    if (!credential) return false;
    if (credential.apiKeyId) {
      return live.has(
        credentialKey("k", credential.apiKeyId, credential.userId),
      );
    }
    return Boolean(
      credential.sessionId &&
        live.has(credentialKey("s", credential.sessionId, credential.userId)),
    );
  };
}

export const SESSIONS_ENDED_EVENT = "user.sessions_ended";

/**
 * Call after someone's sessions or API keys were deleted or disabled (and
 * the change is committed): every instance reads the credentials of that
 * person's open sockets again and closes the ones that ended.
 */
export function publishSessionsEnded(userId: string) {
  void publishEvent(SESSIONS_ENDED_EVENT, { userId }).catch(() => {});
}
