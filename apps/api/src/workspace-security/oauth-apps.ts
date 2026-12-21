import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { recordAudit } from "../audit-log/record";
import db from "../database";
import {
  mcpOauthGrantTable,
  oauthAppTable,
  workspaceTable,
} from "../database/schema";
import { isValidRedirectUri } from "../mcp/redirect-uri";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import { announceOAuthAppChanged } from "./events";

// OAuth apps a workspace admin registers: an outside app (a portal, a script
// with a sign-in, a partner tool) that signs people in with Margaya and calls
// the REST API for them. It is a confidential client of the one OAuth
// authorization server Margaya already runs for MCP (mcp/oauth.ts and the
// /api/mcp/authorize and /api/mcp/token endpoints): code flow with PKCE, a
// client secret at the token endpoint, consent by the person. Its tokens are
// grants with the resource "app": read-only unless the app allows changes and
// the person agreed, never more than the person's role, and limited to the
// app's workspace (utils/app-token.ts). Only a hash of the secret is kept,
// shown once at creation and on rotation.

export const OAUTH_APP_CLIENT_PREFIX = "mgya_";
export const OAUTH_APP_SECRET_PREFIX = "mgys_";
export const MAX_OAUTH_APPS = 25;

const writeLimiter = createRateLimiter({
  name: "oauth-app-write",
  windowSeconds: 60,
  max: 20,
});

export function isOAuthAppClientId(clientId: string | null | undefined) {
  return (
    typeof clientId === "string" &&
    clientId.startsWith(OAUTH_APP_CLIENT_PREFIX) &&
    clientId.length <= 64
  );
}

function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("base64url");
}

function newSecret() {
  const secret = `${OAUTH_APP_SECRET_PREFIX}${randomBytes(32).toString("base64url")}`;
  return { secret, hash: hashSecret(secret), preview: secret.slice(-4) };
}

/** Redirect URIs as stored: trimmed, unique, each one safe. */
export function cleanRedirectUris(uris: readonly string[]): string[] {
  const unique = [...new Set(uris.map((uri) => uri.trim()).filter(Boolean))];
  if (unique.length === 0 || unique.length > 10) {
    throw new HTTPException(400, {
      message: "redirectUris: Give one to ten redirect addresses",
    });
  }
  for (const uri of unique) {
    if (uri.length > 2048 || !isValidRedirectUri(uri)) {
      throw new HTTPException(400, {
        message:
          "redirectUris: Use https addresses (http only for localhost), without a # part or a user name",
      });
    }
  }
  return unique;
}

type AppRow = typeof oauthAppTable.$inferSelect;

function viewOf(row: AppRow, connections = 0) {
  return {
    id: row.id,
    name: row.name,
    clientId: row.clientId,
    secretPreview: row.secretPreview,
    redirectUris: row.redirectUris,
    allowWrite: row.allowWrite,
    enabled: row.disabledAt === null,
    connections,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export type OAuthAppView = ReturnType<typeof viewOf>;

async function findApp(workspaceId: string, appId: string) {
  const [row] = await db
    .select()
    .from(oauthAppTable)
    .where(
      and(
        eq(oauthAppTable.id, appId),
        eq(oauthAppTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: "App not found" });
  return row;
}

/** Ends every connection of an app: its tokens stop at once. */
async function endConnections(clientId: string) {
  await db
    .delete(mcpOauthGrantTable)
    .where(
      and(
        eq(mcpOauthGrantTable.clientId, clientId),
        eq(mcpOauthGrantTable.resource, "app"),
      ),
    );
}

async function connectionCounts(clientIds: string[]) {
  if (clientIds.length === 0) return new Map<string, number>();
  const rows = await db
    .select({
      clientId: mcpOauthGrantTable.clientId,
      count: sql<number>`count(distinct ${mcpOauthGrantTable.userId})::int`,
    })
    .from(mcpOauthGrantTable)
    .where(
      and(
        eq(mcpOauthGrantTable.resource, "app"),
        inArray(mcpOauthGrantTable.clientId, clientIds),
        sql`${mcpOauthGrantTable.expiresAt} > now()`,
      ),
    )
    .groupBy(mcpOauthGrantTable.clientId);
  return new Map(rows.map((row) => [row.clientId, row.count]));
}

export async function listOAuthApps(workspaceId: string) {
  const rows = await db
    .select()
    .from(oauthAppTable)
    .where(eq(oauthAppTable.workspaceId, workspaceId))
    .orderBy(asc(oauthAppTable.createdAt));
  const counts = await connectionCounts(rows.map((row) => row.clientId));
  return {
    apps: rows.map((row) => viewOf(row, counts.get(row.clientId) ?? 0)),
  };
}

export async function createOAuthApp(input: {
  workspaceId: string;
  userId: string;
  name: string;
  redirectUris: string[];
  allowWrite: boolean;
}) {
  await enforceRateLimits([[writeLimiter, input.userId]]);
  const redirectUris = cleanRedirectUris(input.redirectUris);
  const [{ count } = { count: 0 }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(oauthAppTable)
    .where(eq(oauthAppTable.workspaceId, input.workspaceId));
  if (count >= MAX_OAUTH_APPS) {
    throw new HTTPException(422, {
      message: `A workspace can register at most ${MAX_OAUTH_APPS} apps`,
    });
  }
  const { secret, hash, preview } = newSecret();
  const [row] = await db
    .insert(oauthAppTable)
    .values({
      workspaceId: input.workspaceId,
      name: input.name,
      clientId: `${OAUTH_APP_CLIENT_PREFIX}${randomBytes(18).toString("base64url")}`,
      secretHash: hash,
      secretPreview: preview,
      redirectUris,
      allowWrite: input.allowWrite,
      createdBy: input.userId,
    })
    .returning();
  if (!row) throw new Error("The app was not created");
  await recordAudit({
    workspaceId: input.workspaceId,
    action: "oauth_app.created",
    target: { type: "oauth_app", id: row.id, label: row.name },
    metadata: { redirectUris, allowWrite: row.allowWrite },
  });
  await announceOAuthAppChanged(input.workspaceId, row.id);
  return { app: viewOf(row), clientSecret: secret };
}

export async function updateOAuthApp(input: {
  workspaceId: string;
  appId: string;
  userId: string;
  name?: string;
  redirectUris?: string[];
  allowWrite?: boolean;
  enabled?: boolean;
}) {
  await enforceRateLimits([[writeLimiter, input.userId]]);
  const row = await findApp(input.workspaceId, input.appId);
  const patch: Partial<typeof oauthAppTable.$inferInsert> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.redirectUris !== undefined) {
    patch.redirectUris = cleanRedirectUris(input.redirectUris);
  }
  if (input.allowWrite !== undefined) patch.allowWrite = input.allowWrite;
  if (input.enabled !== undefined) {
    patch.disabledAt = input.enabled ? null : (row.disabledAt ?? new Date());
  }
  if (Object.keys(patch).length === 0) return viewOf(row);
  const [updated] = await db
    .update(oauthAppTable)
    .set(patch)
    .where(eq(oauthAppTable.id, row.id))
    .returning();
  // Turning an app off, or taking back its right to change things, ends the
  // connections it has; people connect again under the new terms.
  const turnedOff = input.enabled === false && row.disabledAt === null;
  const lostWrite = input.allowWrite === false && row.allowWrite;
  if (turnedOff || lostWrite) await endConnections(row.clientId);

  const action =
    input.enabled === false && row.disabledAt === null
      ? "oauth_app.disabled"
      : input.enabled === true && row.disabledAt !== null
        ? "oauth_app.enabled"
        : "oauth_app.updated";
  await recordAudit({
    workspaceId: input.workspaceId,
    action,
    target: { type: "oauth_app", id: row.id, label: updated?.name ?? row.name },
    metadata: { changed: Object.keys(patch) },
  });
  await announceOAuthAppChanged(input.workspaceId, row.id);
  return viewOf(updated ?? row);
}

/** A new secret; the old one stops at once. Connections stay. */
export async function rotateOAuthAppSecret(input: {
  workspaceId: string;
  appId: string;
  userId: string;
}) {
  await enforceRateLimits([[writeLimiter, input.userId]]);
  const row = await findApp(input.workspaceId, input.appId);
  const { secret, hash, preview } = newSecret();
  const [updated] = await db
    .update(oauthAppTable)
    .set({ secretHash: hash, secretPreview: preview })
    .where(eq(oauthAppTable.id, row.id))
    .returning();
  await recordAudit({
    workspaceId: input.workspaceId,
    action: "oauth_app.secret_rotated",
    target: { type: "oauth_app", id: row.id, label: row.name },
  });
  await announceOAuthAppChanged(input.workspaceId, row.id);
  return { app: viewOf(updated ?? row), clientSecret: secret };
}

export async function deleteOAuthApp(input: {
  workspaceId: string;
  appId: string;
  userId: string;
}) {
  await enforceRateLimits([[writeLimiter, input.userId]]);
  const row = await findApp(input.workspaceId, input.appId);
  await db.transaction(async (tx) => {
    await tx
      .delete(mcpOauthGrantTable)
      .where(
        and(
          eq(mcpOauthGrantTable.clientId, row.clientId),
          eq(mcpOauthGrantTable.resource, "app"),
        ),
      );
    await tx.delete(oauthAppTable).where(eq(oauthAppTable.id, row.id));
  });
  await recordAudit({
    workspaceId: input.workspaceId,
    action: "oauth_app.deleted",
    target: { type: "oauth_app", id: row.id, label: row.name },
  });
  await announceOAuthAppChanged(input.workspaceId, row.id);
  return { id: row.id, deleted: true as const };
}

// --- The authorization server's side ----------------------------------------------

export type OAuthAppClient = {
  clientId: string;
  redirectUris: string[];
  clientName: string;
  workspaceId: string;
  workspaceName: string;
  allowWrite: boolean;
};

/** A live app by its client id, for the authorize and token endpoints. */
export async function findOAuthAppClient(
  clientId: string,
): Promise<OAuthAppClient | null> {
  if (!isOAuthAppClientId(clientId)) return null;
  const [row] = await db
    .select({
      clientId: oauthAppTable.clientId,
      name: oauthAppTable.name,
      redirectUris: oauthAppTable.redirectUris,
      workspaceId: oauthAppTable.workspaceId,
      workspaceName: workspaceTable.name,
      allowWrite: oauthAppTable.allowWrite,
    })
    .from(oauthAppTable)
    .innerJoin(workspaceTable, eq(workspaceTable.id, oauthAppTable.workspaceId))
    .where(
      and(
        eq(oauthAppTable.clientId, clientId),
        isNull(oauthAppTable.disabledAt),
      ),
    )
    .limit(1);
  if (!row) return null;
  return {
    clientId: row.clientId,
    redirectUris: row.redirectUris,
    clientName: row.name,
    workspaceId: row.workspaceId,
    workspaceName: row.workspaceName,
    allowWrite: row.allowWrite,
  };
}

/** Whether `secret` is the live app's current secret (constant time). */
export async function verifyOAuthAppSecret(
  clientId: string,
  secret: string | undefined,
): Promise<boolean> {
  if (!isOAuthAppClientId(clientId) || !secret || secret.length > 256) {
    return false;
  }
  const [row] = await db
    .select({ secretHash: oauthAppTable.secretHash })
    .from(oauthAppTable)
    .where(
      and(
        eq(oauthAppTable.clientId, clientId),
        isNull(oauthAppTable.disabledAt),
      ),
    )
    .limit(1);
  if (!row) return false;
  const expected = Buffer.from(row.secretHash);
  const received = Buffer.from(hashSecret(secret));
  const ok =
    expected.length === received.length && timingSafeEqual(expected, received);
  if (ok) {
    void db
      .update(oauthAppTable)
      .set({
        lastUsedAt: new Date(),
        updatedAt: sql`${oauthAppTable.updatedAt}`,
      })
      .where(eq(oauthAppTable.clientId, clientId))
      .catch(() => {});
  }
  return ok;
}

/** A live app's workspace and write setting, for the API's token check. */
export async function liveOAuthApp(
  clientId: string,
): Promise<{ workspaceId: string; allowWrite: boolean } | null> {
  const [row] = await db
    .select({
      workspaceId: oauthAppTable.workspaceId,
      allowWrite: oauthAppTable.allowWrite,
    })
    .from(oauthAppTable)
    .where(
      and(
        eq(oauthAppTable.clientId, clientId),
        isNull(oauthAppTable.disabledAt),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Records that a person connected an app (the consent page). */
export async function auditOAuthAppAuthorized(input: {
  clientId: string;
  userId: string;
  write: boolean;
}) {
  const [row] = await db
    .select({
      id: oauthAppTable.id,
      name: oauthAppTable.name,
      workspaceId: oauthAppTable.workspaceId,
    })
    .from(oauthAppTable)
    .where(eq(oauthAppTable.clientId, input.clientId))
    .limit(1);
  if (!row) return;
  await recordAudit({
    workspaceId: row.workspaceId,
    action: "oauth_app.authorized",
    target: { type: "oauth_app", id: row.id, label: row.name },
    metadata: { write: input.write },
    actor: { userId: input.userId },
  });
}
