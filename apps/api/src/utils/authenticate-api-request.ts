import * as Sentry from "@sentry/node";
import { APIError } from "better-auth/api";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { resolveAgentVia } from "../ai-agent/attribution";
import { customKeyMayRead, readOnlyKeyAllows } from "../api-key/scope";
import { auth } from "../auth";
import { isFloorOperatorEmail } from "../floor-operator/identity";
import { MCP_READ_ONLY_PERMISSIONS } from "../mcp/scopes";
import {
  findLegacyMcpSession,
  type McpAccess,
  verifyMcpCallToken,
} from "../mcp/tokens";
import {
  type SharedDeviceRef,
  sharedDeviceKey,
  sharedDeviceRouteAllowed,
} from "../shared-device/scope";
import {
  carriesDeviceSessionToken,
  resolveSharedDeviceSession,
} from "../shared-device/session";
import { isDeviceSessionToken } from "../shared-device/tokens";
import {
  appRouteAllowed,
  verifyAppAccessToken,
} from "../workspace-security/app-token";
import { enforceApiKeyRateLimit } from "./api-key-rate-limit";
import { touchApiKeyLastUsed } from "./api-key-usage";
import {
  isMcpCallToken,
  isMcpClientToken,
  isMcpOAuthToken,
  MCP_ACCESS_TOKEN_PREFIX,
} from "./mcp-oauth-token";
import {
  keyOwnerMustSetUpTwoFactor,
  mustSetUpTwoFactor,
  twoFactorRequiredError,
} from "./two-factor-policy";
import { verifyApiKey } from "./verify-api-key";

/**
 * A person's session on a shared device: bound to the device's cookie, kept
 * in the device's workspace and to routine work (shared-device/scope.ts).
 * Throws when the session must not be used; it has been ended then.
 */
async function useSharedDeviceSession(
  c: Context,
  session: { id: string; userId: string },
): Promise<SharedDeviceRef> {
  const device = await resolveSharedDeviceSession({
    sessionId: session.id,
    userId: session.userId,
    headers: c.req.raw.headers,
  });
  if (!device) throw new HTTPException(401, { message: "Unauthorized" });
  c.set("apiKey", sharedDeviceKey(session.userId, device));
  return device;
}

// User is tagged on Sentry's isolation scope; the per-request isolation
// scope is forked by Sentry.withIsolationScope in the api.use("*", ...)
// middleware, so this only affects the in-flight request.
function attachUserToScope(userId: string) {
  Sentry.setUser({ id: userId });
}

function isAuthRejection(error: unknown) {
  if (!(error instanceof APIError)) {
    return false;
  }
  const status = typeof error.statusCode === "number" ? error.statusCode : 0;
  return status >= 400 && status < 500;
}

async function getSession(headers: Headers) {
  try {
    // A shared device's session is never extended by use; its own limits
    // apply (shared-device/session.ts).
    return await auth.api.getSession({
      headers,
      ...(carriesDeviceSessionToken(headers)
        ? { query: { disableRefresh: true } }
        : {}),
    });
  } catch (error) {
    if (isAuthRejection(error)) {
      return null;
    }
    throw error;
  }
}

async function getSessionFromBearerOnlyHeaders(c: Context) {
  const headers = new Headers(c.req.raw.headers);
  headers.delete("cookie");

  return getSession(headers);
}

function parseBearerToken(authHeader: string | undefined): {
  token: string | null;
  malformed: boolean;
} {
  if (!authHeader) {
    return { token: null, malformed: false };
  }

  if (!authHeader.match(/^Bearer\b/i)) {
    return { token: null, malformed: false };
  }

  const match = authHeader.match(/^Bearer\s+(\S+)$/i);
  if (!match) {
    return { token: null, malformed: true };
  }

  return {
    token: match[1] ?? null,
    malformed: false,
  };
}

type VerifiedApiKey = NonNullable<
  Awaited<ReturnType<typeof verifyApiKey>>
>["key"];

/**
 * Rate-limits an API-key request (429 over the limit) and records that the
 * key was used. Session and MCP connection callers never come through here.
 */
export async function admitApiKey(c: Context, keyId: string, ownerId: string) {
  await enforceApiKeyRateLimit(c, keyId);
  if (await keyOwnerMustSetUpTwoFactor(ownerId)) throw twoFactorRequiredError();
  void touchApiKeyLastUsed(keyId);
}

/**
 * Required two-factor: an account that still has to set it up gets no further
 * than the one route the setup screen reads.
 */
async function assertTwoFactorPolicy(
  c: Context,
  user: Parameters<typeof mustSetUpTwoFactor>[0],
) {
  if (c.req.method === "GET" && c.req.path === "/api/user/security") return;
  if (await mustSetUpTwoFactor(user)) throw twoFactorRequiredError();
}

async function useApiKey(c: Context, key: VerifiedApiKey) {
  await admitApiKey(c, key.id, key.userId);
  c.set("userId", key.userId);
  c.set("userEmail", "");
  c.set("user", null);
  c.set("session", null);
  c.set("apiKey", {
    id: key.id,
    userId: key.userId,
    enabled: key.enabled,
    permissions: key.permissions,
    projectIds: key.projectIds,
    readOnly: key.readOnly,
    // An agent run's key: who the agent acts for (ai-agent/attribution.ts).
    agentRun: key.metadata ? await resolveAgentVia(key) : null,
  });
  attachUserToScope(key.userId);
  // A read-only key never changes anything, whatever the route checks.
  if (key.readOnly && !readOnlyKeyAllows(c.req.method, c.req.path)) {
    throw new HTTPException(403, { message: "This API key is read-only" });
  }
  if (
    key.permissions &&
    !customKeyMayRead(key.permissions, c.req.method, c.req.path)
  ) {
    throw new HTTPException(403, { message: "Insufficient API key scope" });
  }
}

/**
 * The limits of an MCP or A2A connection, in the shape of a scoped API key
 * so every scope check applies to it unchanged (api-key/scope.ts): read-only
 * unless the person allowed changes, never more than their role. It has no
 * key row, hence the empty id.
 */
function mcpConnectionKey(access: McpAccess) {
  return {
    id: "",
    userId: access.userId,
    enabled: true,
    permissions: access.write ? null : MCP_READ_ONLY_PERMISSIONS,
    projectIds: null,
    readOnly: !access.write,
    agentRun: null,
    mcpGrantId: access.grantId,
  };
}

/**
 * A call the MCP or A2A handler makes for a connection (mcp/tokens.ts).
 * Never a session: no user or session is set, so account routes refuse it.
 */
async function useMcpCallToken(c: Context, token: string) {
  const access =
    // A connection has no sockets of its own.
    c.req.header("upgrade")?.toLowerCase() === "websocket"
      ? null
      : await verifyMcpCallToken(token);
  if (!access) throw new HTTPException(401, { message: "Unauthorized" });
  if (await keyOwnerMustSetUpTwoFactor(access.userId)) {
    throw twoFactorRequiredError();
  }
  c.set("userId", access.userId);
  c.set("userEmail", "");
  c.set("user", null);
  c.set("session", null);
  c.set("apiKey", mcpConnectionKey(access));
  attachUserToScope(access.userId);
  if (!access.write && !readOnlyKeyAllows(c.req.method, c.req.path)) {
    throw new HTTPException(403, { message: "This connection is read-only" });
  }
}

/**
 * A workspace OAuth app acting for the person who connected it
 * (workspace-security/app-token.ts): a scoped key of theirs, limited to the
 * app's workspace and to the routes that resolve one. Never a session.
 */
async function useAppAccessToken(c: Context, token: string) {
  const access =
    c.req.header("upgrade")?.toLowerCase() === "websocket" ||
    !token.startsWith(MCP_ACCESS_TOKEN_PREFIX)
      ? null
      : await verifyAppAccessToken(token);
  if (!access) throw new HTTPException(401, { message: "Unauthorized" });
  if (await keyOwnerMustSetUpTwoFactor(access.userId)) {
    throw twoFactorRequiredError();
  }
  c.set("userId", access.userId);
  c.set("userEmail", "");
  c.set("user", null);
  c.set("session", null);
  c.set("apiKey", {
    ...mcpConnectionKey(access),
    appWorkspaceId: access.workspaceId,
  });
  attachUserToScope(access.userId);
  if (!appRouteAllowed(c.req.path, c.req.method)) {
    throw new HTTPException(403, {
      message: "OAuth apps can't use this route",
    });
  }
  if (!access.write && !readOnlyKeyAllows(c.req.method, c.req.path)) {
    throw new HTTPException(403, { message: "This connection is read-only" });
  }
}

/**
 * The session of a Bearer token. A legacy connection token is read without
 * Better Auth, which would renew it on use.
 */
async function bearerSession(c: Context, token: string) {
  if (isMcpOAuthToken(token)) return findLegacyMcpSession(token);
  return getSessionFromBearerOnlyHeaders(c);
}

export async function authenticateApiRequest(c: Context): Promise<void> {
  const { token, malformed } = parseBearerToken(c.req.header("Authorization"));
  if (malformed) {
    throw new HTTPException(401, { message: "Unauthorized" });
  }

  if (isMcpCallToken(token)) {
    await useMcpCallToken(c, token as string);
    return;
  }
  // An access or refresh token is for its own endpoint, not for the API;
  // only a workspace OAuth app's access token works here.
  if (isMcpClientToken(token)) {
    await useAppAccessToken(c, token as string);
    return;
  }

  const apiKeyHeader = c.req.header("x-api-key")?.trim();
  if (!token && apiKeyHeader) {
    const apiKeyResult = await verifyApiKey(apiKeyHeader);
    if (!apiKeyResult?.valid || !apiKeyResult.key) {
      throw new HTTPException(401, { message: "Unauthorized" });
    }
    await useApiKey(c, apiKeyResult.key);
    return;
  }

  // A shared device's session is a cookie of its browser, never a token.
  if (isDeviceSessionToken(token)) {
    throw new HTTPException(401, { message: "Unauthorized" });
  }

  if (token) {
    const apiKeyResult = await verifyApiKey(token);
    if (apiKeyResult?.valid && apiKeyResult.key) {
      await useApiKey(c, apiKeyResult.key);
      return;
    }
    const sessionResult = await bearerSession(c, token);
    // Decided on the session Better Auth resolved: an encoded token reads
    // differently above.
    if (
      isDeviceSessionToken(sessionResult?.session?.token) ||
      isFloorOperatorEmail(sessionResult?.user?.email)
    ) {
      throw new HTTPException(401, { message: "Unauthorized" });
    }
    if (sessionResult?.user && sessionResult.session) {
      await assertTwoFactorPolicy(c, sessionResult.user);
      c.set("user", sessionResult.user);
      c.set("session", sessionResult.session);
      c.set("userId", sessionResult.user.id);
      c.set("userEmail", sessionResult.user.email ?? "");
      attachUserToScope(sessionResult.user.id);
      return;
    }
    throw new HTTPException(401, { message: "Unauthorized" });
  }

  const sessionResult = await getSession(c.req.raw.headers);
  c.set("user", sessionResult?.user ?? null);
  c.set("session", sessionResult?.session ?? null);
  c.set("userId", sessionResult?.user?.id ?? "");
  c.set("userEmail", sessionResult?.user?.email ?? "");

  if (!sessionResult?.user) {
    throw new HTTPException(401, { message: "Unauthorized" });
  }

  const onDevice = Boolean(
    sessionResult.session && isDeviceSessionToken(sessionResult.session.token),
  );
  // The session hook already refuses floor operators anywhere but a shared
  // device; this holds the line if a session ever got past it.
  if (!onDevice && isFloorOperatorEmail(sessionResult.user.email)) {
    throw new HTTPException(401, { message: "Unauthorized" });
  }
  await assertTwoFactorPolicy(c, sessionResult.user);
  if (sessionResult.session && onDevice) {
    const device = await useSharedDeviceSession(c, sessionResult.session);
    if (
      !sharedDeviceRouteAllowed(c.req.method, c.req.path, device, {
        workspaceId: c.req.query("workspaceId"),
      })
    ) {
      throw new HTTPException(403, {
        message: "Not available on a shared device",
      });
    }
  }
  attachUserToScope(sessionResult.user.id);
}

export async function resolveAssetBearerOrCookie(c: Context): Promise<{
  userId: string;
  apiKeyId?: string;
  keyPermissions?: Record<string, string[]> | null;
  keyProjectIds?: string[] | null;
  /** Set for a shared device's session: the only workspace it reaches. */
  sharedDeviceWorkspaceId?: string;
}> {
  const { token, malformed } = parseBearerToken(c.req.header("Authorization"));
  if (malformed || isDeviceSessionToken(token)) {
    throw new HTTPException(401, { message: "Unauthorized" });
  }

  if (isMcpCallToken(token)) {
    const access = await verifyMcpCallToken(token as string);
    if (!access) throw new HTTPException(401, { message: "Unauthorized" });
    if (await keyOwnerMustSetUpTwoFactor(access.userId)) {
      throw twoFactorRequiredError();
    }
    // On the request, so the workspace check sees a connection, not a
    // signed-in person (utils/admin-api-keys.ts).
    const key = mcpConnectionKey(access);
    c.set("apiKey", key);
    return { userId: access.userId, keyPermissions: key.permissions };
  }
  if (isMcpClientToken(token)) {
    throw new HTTPException(401, { message: "Unauthorized" });
  }

  const apiKeyHeader = c.req.header("x-api-key")?.trim();
  if (!token && apiKeyHeader) {
    const apiKeyResult = await verifyApiKey(apiKeyHeader);
    if (apiKeyResult?.valid && apiKeyResult.key) {
      await admitApiKey(c, apiKeyResult.key.id, apiKeyResult.key.userId);
      return {
        userId: apiKeyResult.key.userId,
        apiKeyId: apiKeyResult.key.id,
        keyPermissions: apiKeyResult.key.permissions,
        keyProjectIds: apiKeyResult.key.projectIds,
      };
    }
    throw new HTTPException(401, { message: "Unauthorized" });
  }

  if (token) {
    const apiKeyResult = await verifyApiKey(token);
    if (apiKeyResult?.valid && apiKeyResult.key) {
      await admitApiKey(c, apiKeyResult.key.id, apiKeyResult.key.userId);
      return {
        userId: apiKeyResult.key.userId,
        apiKeyId: apiKeyResult.key.id,
        keyPermissions: apiKeyResult.key.permissions,
        keyProjectIds: apiKeyResult.key.projectIds,
      };
    }
    const sessionResult = await bearerSession(c, token);
    if (isDeviceSessionToken(sessionResult?.session?.token)) {
      throw new HTTPException(401, { message: "Unauthorized" });
    }
    if (sessionResult?.user?.id) {
      await assertTwoFactorPolicy(c, sessionResult.user);
      return { userId: sessionResult.user.id };
    }
    throw new HTTPException(401, { message: "Unauthorized" });
  }

  const sessionResult = await getSession(c.req.raw.headers);
  if (!sessionResult?.user) {
    throw new HTTPException(401, { message: "Unauthorized" });
  }

  await assertTwoFactorPolicy(c, sessionResult.user);
  if (
    sessionResult.session &&
    isDeviceSessionToken(sessionResult.session.token)
  ) {
    const device = await useSharedDeviceSession(c, sessionResult.session);
    const key = sharedDeviceKey(sessionResult.user.id, device);
    return {
      userId: sessionResult.user.id,
      keyPermissions: key.permissions,
      keyProjectIds: key.projectIds,
      sharedDeviceWorkspaceId: device.workspaceId,
    };
  }
  return { userId: sessionResult.user.id };
}
