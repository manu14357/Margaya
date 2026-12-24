import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { and, desc, eq, gt, inArray, isNull, lte, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  mcpOauthGrantTable,
  mcpOauthTokenTable,
  sessionTable,
  userTable,
} from "../database/schema";
import { isFloorOperator } from "../floor-operator/identity";
import {
  MCP_ACCESS_TOKEN_PREFIX,
  MCP_CALL_TOKEN_PREFIX,
  MCP_OAUTH_TOKEN_PREFIX,
  MCP_REFRESH_TOKEN_PREFIX,
} from "../utils/mcp-oauth-token";
import { secretBoxKey } from "../utils/secret-box";
import { scopeAllowsWrite, scopeString } from "./scopes";

// The tokens of MCP and A2A connections. A person's approval of a client is
// a grant; its access tokens are short-lived and its refresh tokens are used
// once. Only SHA-256 hashes are stored. None of this is a sign-in session.

export type McpResource = "mcp" | "a2a";
/** What a grant's tokens work at: an MCP or A2A endpoint, or "app" (a
 * workspace's OAuth app, workspace-security/oauth-apps.ts) at the REST API. */
export type GrantResource = McpResource | "app";

export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
// A connection nobody refreshes for this long ends.
export const REFRESH_IDLE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// A connection ends here however often it is refreshed; the person approves
// the client again.
export const GRANT_TTL_MS = 90 * 24 * 60 * 60 * 1000;
export const CALL_TOKEN_TTL_MS = 10 * 60 * 1000;
const LAST_USED_RESOLUTION_MS = 60 * 1000;
const CLEANUP_BATCH = 500;

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type IssuedTokens = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  scope: string;
};

function newToken(prefix: string): string {
  return `${prefix}${randomBytes(32).toString("base64url")}`;
}

export function hashMcpToken(token: string): string {
  return createHash("sha256").update(token).digest("base64url");
}

// A banned person's connections stop working until the ban ends, as their
// API keys do (utils/verify-api-key.ts). Agents never hold a connection.
const ownerMayConnect = sql`${userTable.kind} = 'human' and (${userTable.banned} is not true or (${userTable.banExpires} is not null and ${userTable.banExpires} <= now()))`;

async function issueTokens(
  tx: Transaction,
  grant: { id: string; expiresAt: Date },
  accessScope: string,
  refreshScope: string,
  now: Date,
): Promise<IssuedTokens> {
  const accessToken = newToken(MCP_ACCESS_TOKEN_PREFIX);
  const refreshToken = newToken(MCP_REFRESH_TOKEN_PREFIX);
  const grantEnd = grant.expiresAt.getTime();
  const accessEnd = Math.min(
    now.getTime() + ACCESS_TOKEN_TTL_SECONDS * 1000,
    grantEnd,
  );
  await tx.insert(mcpOauthTokenTable).values([
    {
      grantId: grant.id,
      kind: "access",
      tokenHash: hashMcpToken(accessToken),
      scope: accessScope,
      expiresAt: new Date(accessEnd),
      createdAt: now,
    },
    {
      grantId: grant.id,
      kind: "refresh",
      tokenHash: hashMcpToken(refreshToken),
      scope: refreshScope,
      expiresAt: new Date(
        Math.min(now.getTime() + REFRESH_IDLE_TTL_MS, grantEnd),
      ),
      createdAt: now,
    },
  ]);
  return {
    accessToken,
    refreshToken,
    expiresIn: Math.max(1, Math.floor((accessEnd - now.getTime()) / 1000)),
    scope: accessScope,
  };
}

/** Records an approved connection and issues its first tokens. */
export async function createMcpGrant(input: {
  userId: string;
  clientId: string;
  clientName?: string | null;
  clientHost?: string | null;
  resource: GrantResource;
  write: boolean;
}): Promise<IssuedTokens> {
  // Floor operators work only on shared devices, never through a connection.
  if (await isFloorOperator(input.userId)) {
    throw new HTTPException(403, { message: "Forbidden" });
  }
  const now = new Date();
  const scope = scopeString(input.write);
  return db.transaction(async (tx) => {
    const [grant] = await tx
      .insert(mcpOauthGrantTable)
      .values({
        userId: input.userId,
        clientId: input.clientId,
        clientName: input.clientName?.slice(0, 100) || null,
        clientHost: input.clientHost?.slice(0, 255) || null,
        resource: input.resource,
        scope,
        createdAt: now,
        lastUsedAt: now,
        expiresAt: new Date(now.getTime() + GRANT_TTL_MS),
      })
      .returning({
        id: mcpOauthGrantTable.id,
        expiresAt: mcpOauthGrantTable.expiresAt,
      });
    if (!grant) throw new Error("MCP grant was not created");
    return issueTokens(tx, grant, scope, scope, now);
  });
}

export type RefreshResult =
  | ({ ok: true } & IssuedTokens)
  | { ok: false; error: "invalid_grant" | "invalid_scope" | "invalid_target" };

/**
 * Trades a refresh token for new tokens. The token must belong to the
 * client and is used up; presenting a used one again means it was copied,
 * so the whole connection is revoked. A request may narrow the scope, never
 * widen it.
 */
export async function refreshMcpGrant(input: {
  refreshToken: string;
  clientId: string;
  scope?: string;
  /** When the request names a resource, it must be the grant's. */
  resource?: GrantResource;
}): Promise<RefreshResult> {
  if (!input.refreshToken.startsWith(MCP_REFRESH_TOKEN_PREFIX)) {
    return { ok: false, error: "invalid_grant" };
  }
  const tokenHash = hashMcpToken(input.refreshToken);
  const result = await db.transaction(
    async (tx): Promise<RefreshResult & { reusedGrantId?: string }> => {
      const [row] = await tx
        .select({
          tokenId: mcpOauthTokenTable.id,
          usedAt: mcpOauthTokenTable.usedAt,
          tokenExpiresAt: mcpOauthTokenTable.expiresAt,
          grantId: mcpOauthGrantTable.id,
          clientId: mcpOauthGrantTable.clientId,
          resource: mcpOauthGrantTable.resource,
          grantScope: mcpOauthGrantTable.scope,
          grantExpiresAt: mcpOauthGrantTable.expiresAt,
        })
        .from(mcpOauthTokenTable)
        .innerJoin(
          mcpOauthGrantTable,
          eq(mcpOauthGrantTable.id, mcpOauthTokenTable.grantId),
        )
        .innerJoin(
          userTable,
          and(eq(userTable.id, mcpOauthGrantTable.userId), ownerMayConnect),
        )
        .where(
          and(
            eq(mcpOauthTokenTable.tokenHash, tokenHash),
            eq(mcpOauthTokenTable.kind, "refresh"),
          ),
        )
        .limit(1);
      if (!row || row.clientId !== input.clientId) {
        return { ok: false, error: "invalid_grant" };
      }

      const revoke = async (reused: boolean) => {
        await tx
          .delete(mcpOauthGrantTable)
          .where(eq(mcpOauthGrantTable.id, row.grantId));
        return {
          ok: false as const,
          error: "invalid_grant" as const,
          ...(reused ? { reusedGrantId: row.grantId } : {}),
        };
      };

      if (row.usedAt) return revoke(true);
      const now = new Date();
      if (row.tokenExpiresAt <= now || row.grantExpiresAt <= now) {
        return revoke(false);
      }

      if (input.resource && input.resource !== row.resource) {
        return { ok: false, error: "invalid_target" };
      }
      const grantWrite = scopeAllowsWrite(row.grantScope);
      const wantsWrite =
        input.scope === undefined ? grantWrite : scopeAllowsWrite(input.scope);
      if (wantsWrite && !grantWrite) {
        return { ok: false, error: "invalid_scope" };
      }

      // Two requests racing with the same token: the loser is a replay.
      const claimed = await tx
        .update(mcpOauthTokenTable)
        .set({ usedAt: now })
        .where(
          and(
            eq(mcpOauthTokenTable.id, row.tokenId),
            isNull(mcpOauthTokenTable.usedAt),
          ),
        )
        .returning({ id: mcpOauthTokenTable.id });
      if (claimed.length === 0) return revoke(true);

      await tx
        .update(mcpOauthGrantTable)
        .set({ lastUsedAt: now })
        .where(eq(mcpOauthGrantTable.id, row.grantId));
      const tokens = await issueTokens(
        tx,
        { id: row.grantId, expiresAt: row.grantExpiresAt },
        scopeString(wantsWrite),
        row.grantScope,
        now,
      );
      return { ok: true, ...tokens };
    },
  );
  if (!result.ok && result.reusedGrantId) {
    console.warn("mcp oauth: a used refresh token came back; grant revoked", {
      grantId: result.reusedGrantId,
    });
    return { ok: false, error: result.error };
  }
  return result;
}

export type McpAccess = {
  userId: string;
  grantId: string;
  resource: GrantResource;
  write: boolean;
};

/**
 * The connection an access token belongs to, when it is live and was issued
 * for `resource`. A token for the MCP endpoint is not one for A2A.
 */
export async function verifyMcpAccessToken(
  token: string,
  resource: GrantResource,
): Promise<McpAccess | null> {
  if (!token.startsWith(MCP_ACCESS_TOKEN_PREFIX)) return null;
  const now = new Date();
  const [row] = await db
    .select({
      scope: mcpOauthTokenTable.scope,
      grantId: mcpOauthGrantTable.id,
      userId: mcpOauthGrantTable.userId,
      resource: mcpOauthGrantTable.resource,
      grantScope: mcpOauthGrantTable.scope,
      lastUsedAt: mcpOauthGrantTable.lastUsedAt,
    })
    .from(mcpOauthTokenTable)
    .innerJoin(
      mcpOauthGrantTable,
      eq(mcpOauthGrantTable.id, mcpOauthTokenTable.grantId),
    )
    .innerJoin(
      userTable,
      and(eq(userTable.id, mcpOauthGrantTable.userId), ownerMayConnect),
    )
    .where(
      and(
        eq(mcpOauthTokenTable.tokenHash, hashMcpToken(token)),
        eq(mcpOauthTokenTable.kind, "access"),
        gt(mcpOauthTokenTable.expiresAt, now),
        gt(mcpOauthGrantTable.expiresAt, now),
      ),
    )
    .limit(1);
  if (!row || row.resource !== resource) return null;

  if (
    !row.lastUsedAt ||
    now.getTime() - row.lastUsedAt.getTime() > LAST_USED_RESOLUTION_MS
  ) {
    void db
      .update(mcpOauthGrantTable)
      .set({ lastUsedAt: now })
      .where(eq(mcpOauthGrantTable.id, row.grantId))
      .catch(() => {});
  }
  return {
    userId: row.userId,
    grantId: row.grantId,
    resource: row.resource,
    // The grant is the ceiling of every token it issued.
    write: scopeAllowsWrite(row.scope) && scopeAllowsWrite(row.grantScope),
  };
}

// The MCP and A2A handlers act through the API's own routes. They don't
// forward the client's access token (it is valid at their endpoint only);
// they sign a short-lived call token naming the grant and the access level,
// which the API accepts while the grant still holds a live access token.
// Clients never see it.

function signCallToken(payload: string): string {
  return createHmac("sha256", secretBoxKey("mcp-call-token"))
    .update(payload)
    .digest("base64url");
}

export function mintMcpCallToken(
  access: Pick<McpAccess, "grantId" | "write">,
  ttlMs: number = CALL_TOKEN_TTL_MS,
): string {
  const payload = Buffer.from(
    JSON.stringify({
      g: access.grantId,
      w: access.write ? 1 : 0,
      e: Math.floor((Date.now() + ttlMs) / 1000),
    }),
  ).toString("base64url");
  return `${MCP_CALL_TOKEN_PREFIX}${payload}.${signCallToken(payload)}`;
}

function readCallToken(
  token: string,
): { grantId: string; write: boolean } | null {
  if (!token.startsWith(MCP_CALL_TOKEN_PREFIX)) return null;
  const [payload, signature, ...rest] = token
    .slice(MCP_CALL_TOKEN_PREFIX.length)
    .split(".");
  if (!payload || !signature || rest.length > 0) return null;
  const expected = Buffer.from(signCallToken(payload));
  const received = Buffer.from(signature);
  if (
    expected.length !== received.length ||
    !timingSafeEqual(expected, received)
  ) {
    return null;
  }
  let claims: { g?: unknown; w?: unknown; e?: unknown };
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof claims.g !== "string" || typeof claims.e !== "number") return null;
  if (claims.e * 1000 <= Date.now()) return null;
  return { grantId: claims.g, write: claims.w === 1 };
}

/** The connection behind a call token, while its grant is still in use. */
export async function verifyMcpCallToken(
  token: string,
): Promise<McpAccess | null> {
  const claims = readCallToken(token);
  if (!claims) return null;
  const [row] = await db
    .select({
      userId: mcpOauthGrantTable.userId,
      resource: mcpOauthGrantTable.resource,
      scope: mcpOauthGrantTable.scope,
    })
    .from(mcpOauthGrantTable)
    .innerJoin(
      userTable,
      and(eq(userTable.id, mcpOauthGrantTable.userId), ownerMayConnect),
    )
    .where(
      and(
        eq(mcpOauthGrantTable.id, claims.grantId),
        gt(mcpOauthGrantTable.expiresAt, sql`now()`),
        // Revoked, expired or no longer refreshed: the call token dies with
        // the client's own access.
        sql`exists (select 1 from ${mcpOauthTokenTable} where ${mcpOauthTokenTable.grantId} = ${mcpOauthGrantTable.id} and ${mcpOauthTokenTable.kind} = 'access' and ${mcpOauthTokenTable.expiresAt} > now())`,
      ),
    )
    .limit(1);
  if (!row) return null;
  return {
    userId: row.userId,
    grantId: claims.grantId,
    resource: row.resource,
    write: claims.write && scopeAllowsWrite(row.scope),
  };
}

/**
 * RFC 7009: revokes the connection a token (access or refresh) belongs to,
 * for the client it was issued to. Unknown tokens are not an error.
 */
export async function revokeMcpToken(
  token: string,
  clientId: string,
): Promise<void> {
  if (
    !token.startsWith(MCP_ACCESS_TOKEN_PREFIX) &&
    !token.startsWith(MCP_REFRESH_TOKEN_PREFIX)
  ) {
    return;
  }
  const grants = db
    .select({ id: mcpOauthTokenTable.grantId })
    .from(mcpOauthTokenTable)
    .where(eq(mcpOauthTokenTable.tokenHash, hashMcpToken(token)));
  await db
    .delete(mcpOauthGrantTable)
    .where(
      and(
        inArray(mcpOauthGrantTable.id, grants),
        eq(mcpOauthGrantTable.clientId, clientId),
      ),
    );
}

// A grant is in use while it can still be refreshed or holds a live access
// token.
const grantInUse = sql`${mcpOauthGrantTable.expiresAt} > now() and exists (select 1 from ${mcpOauthTokenTable} where ${mcpOauthTokenTable.grantId} = ${mcpOauthGrantTable.id} and ${mcpOauthTokenTable.expiresAt} > now() and ${mcpOauthTokenTable.usedAt} is null)`;

/** A person's connections, newest first. Tokens never leave the server. */
export async function listMcpConnections(userId: string) {
  const rows = await db
    .select({
      id: mcpOauthGrantTable.id,
      clientName: mcpOauthGrantTable.clientName,
      clientHost: mcpOauthGrantTable.clientHost,
      resource: mcpOauthGrantTable.resource,
      scope: mcpOauthGrantTable.scope,
      createdAt: mcpOauthGrantTable.createdAt,
      lastUsedAt: mcpOauthGrantTable.lastUsedAt,
      expiresAt: mcpOauthGrantTable.expiresAt,
    })
    .from(mcpOauthGrantTable)
    .where(and(eq(mcpOauthGrantTable.userId, userId), grantInUse))
    .orderBy(desc(mcpOauthGrantTable.createdAt));
  return rows.map((row) => ({
    id: row.id,
    clientName: row.clientName,
    clientHost: row.clientHost,
    resource: row.resource,
    write: scopeAllowsWrite(row.scope),
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt.toISOString(),
  }));
}

/** Ends one of the person's connections: every token of it stops at once. */
export async function revokeMcpConnection(
  userId: string,
  grantId: string,
): Promise<boolean> {
  const deleted = await db
    .delete(mcpOauthGrantTable)
    .where(
      and(
        eq(mcpOauthGrantTable.id, grantId),
        eq(mcpOauthGrantTable.userId, userId),
      ),
    )
    .returning({ id: mcpOauthGrantTable.id });
  return deleted.length > 0;
}

/**
 * A legacy connection token: a session row from before connections had
 * their own tokens. Read straight from the table, so using it never renews
 * it; it ends at the expiry it already has.
 */
export async function findLegacyMcpSession(token: string) {
  if (!token.startsWith(MCP_OAUTH_TOKEN_PREFIX)) return null;
  const [row] = await db
    .select({ session: sessionTable, user: userTable })
    .from(sessionTable)
    .innerJoin(
      userTable,
      and(eq(userTable.id, sessionTable.userId), ownerMayConnect),
    )
    .where(
      and(
        eq(sessionTable.token, token),
        gt(sessionTable.expiresAt, new Date()),
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * Hourly: removes expired tokens, connections that can no longer be used,
 * and expired legacy connection sessions. Bounded, and safe on every
 * instance.
 */
export async function runMcpOauthCleanup(): Promise<{
  tokens: number;
  grants: number;
}> {
  // ARRAY(...) picks each batch once (see sweepExpired in oauth-store.ts).
  const tokens = await db.execute(sql`
    DELETE FROM ${mcpOauthTokenTable} WHERE id = ANY(ARRAY(
      SELECT id FROM ${mcpOauthTokenTable}
      WHERE expires_at <= now()
      ORDER BY expires_at LIMIT ${CLEANUP_BATCH}
      FOR UPDATE SKIP LOCKED
    ))
  `);
  const grants = await db.execute(sql`
    DELETE FROM ${mcpOauthGrantTable} WHERE id = ANY(ARRAY(
      SELECT id FROM ${mcpOauthGrantTable}
      WHERE NOT (${grantInUse})
      LIMIT ${CLEANUP_BATCH}
      FOR UPDATE SKIP LOCKED
    ))
  `);
  await db
    .delete(sessionTable)
    .where(
      and(
        sql`starts_with(${sessionTable.token}, ${MCP_OAUTH_TOKEN_PREFIX})`,
        lte(sessionTable.expiresAt, new Date()),
      ),
    );
  return { tokens: tokens.rowCount ?? 0, grants: grants.rowCount ?? 0 };
}
