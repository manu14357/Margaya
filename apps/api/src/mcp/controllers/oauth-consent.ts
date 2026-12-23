import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { auth } from "../../auth";
import db from "../../database";
import { workspaceUserTable } from "../../database/schema";
import { publishEvent } from "../../events";
import type { z } from "../../openapi";
import { carriesDeviceSessionToken } from "../../shared-device/session";
import { isDeviceSessionToken } from "../../shared-device/tokens";
import { isMcpCredential } from "../../utils/mcp-oauth-token";
import { auditOAuthAppAuthorized } from "../../workspace-security/oauth-apps";
import { oauthIssuer, resourceAudience } from "../metadata";
import {
  consumeAuthorizationRequest,
  createAuthCode,
  createAuthorizationRequest,
  getAuthorizationRequest,
  getClient,
  registerClient,
} from "../oauth";
import type {
  authorizationDecisionSchema,
  authorizationQuerySchema,
  clientRegistrationSchema,
} from "../schemas";
import { scopeAllowsWrite } from "../scopes";

async function isWorkspaceMember(workspaceId: string, userId: string) {
  const [row] = await db
    .select({ id: workspaceUserTable.id })
    .from(workspaceUserTable)
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        eq(workspaceUserTable.userId, userId),
      ),
    )
    .limit(1);
  return Boolean(row);
}

const clientUrl = process.env.MARGAYA_CLIENT_URL || "http://localhost:5173";

type ClientRegistrationInput = z.infer<typeof clientRegistrationSchema>;
type AuthorizationInput = z.infer<typeof authorizationQuerySchema>;
type AuthorizationDecisionInput = z.infer<typeof authorizationDecisionSchema>;

type OAuthErrorStatus = 400 | 401 | 403 | 404;

function throwOAuthError(status: OAuthErrorStatus, error: string): never {
  throw new HTTPException(status, {
    res: Response.json({ error }, { status }),
  });
}

function buildAuthorizationRedirect(
  request: { redirectUri: string; state?: string },
  params: Record<string, string>,
): string {
  const url = new URL(request.redirectUri);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  if (request.state !== undefined) {
    url.searchParams.set("state", request.state);
  }
  // RFC 9207: the client checks who answered before redeeming the code.
  url.searchParams.set("iss", oauthIssuer());
  return url.toString();
}

function isTrustedConsentOrigin(origin: string | undefined): boolean {
  if (!origin) return false;

  try {
    return new URL(origin).origin === new URL(clientUrl).origin;
  } catch {
    return false;
  }
}

export async function registerMcpClient(input: ClientRegistrationInput) {
  const client = await registerClient({
    redirectUris: input.redirect_uris,
    clientName: input.client_name,
  });

  return {
    client_id: client.clientId,
    client_id_issued_at: client.issuedAt,
    redirect_uris: client.redirectUris,
    client_name: client.clientName,
    token_endpoint_auth_method: "none" as const,
    grant_types: ["authorization_code" as const, "refresh_token" as const],
    response_types: ["code" as const],
  };
}

/**
 * The person approving a connection, from their own sign-in only. An API
 * key or another connection's token must not approve one: it would trade a
 * limited credential for a wider one.
 */
async function consentingUserId(headers: Headers): Promise<string | null> {
  const bearer = headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (isMcpCredential(bearer) || carriesDeviceSessionToken(headers)) {
    return null;
  }
  const own = new Headers(headers);
  // Better Auth answers an API key with a session of its owner.
  own.delete("x-api-key");
  const session = await auth.api.getSession({ headers: own });
  if (
    !session?.user?.id ||
    isMcpCredential(session.session?.token) ||
    // Nor can a person unlocked on a shared device.
    isDeviceSessionToken(session.session?.token)
  ) {
    return null;
  }
  return session.user.id;
}

export async function beginMcpAuthorization(
  input: AuthorizationInput,
): Promise<string> {
  const client = await getClient(input.client_id);
  if (!client) throwOAuthError(400, "invalid_client");
  if (!client.redirectUris.includes(input.redirect_uri)) {
    throwOAuthError(400, "invalid_redirect_uri");
  }

  const requestId = await createAuthorizationRequest({
    clientId: input.client_id,
    codeChallenge: input.code_challenge,
    redirectUri: input.redirect_uri,
    state: input.state,
    resource: input.resource,
    // A workspace's OAuth app asks for changes only when its admins allow it.
    writeRequested:
      scopeAllowsWrite(input.scope) && (client.app?.allowWrite ?? true),
  });
  const consentUrl = new URL("/mcp/authorize", clientUrl);
  consentUrl.searchParams.set("request_id", requestId);
  return consentUrl.toString();
}

export async function getMcpAuthorizationRequest(requestId: string) {
  const request = await getAuthorizationRequest(requestId);
  if (!request) throwOAuthError(404, "invalid_or_expired_request");

  const client = await getClient(request.clientId);
  if (!client) throwOAuthError(400, "invalid_client");

  return {
    client_name: client.clientName ?? "MCP client",
    redirect_uri: request.redirectUri,
    ...(client.metadataHost
      ? { client_metadata_host: client.metadataHost }
      : {}),
    ...(client.app ? { workspace_name: client.app.workspaceName } : {}),
    resource: client.app
      ? ("app" as const)
      : resourceAudience(request.resource),
    write_requested: request.writeRequested === true,
  };
}

export async function decideMcpAuthorizationRequest(params: {
  requestId: string;
  decision: AuthorizationDecisionInput;
  headers: Headers;
  origin?: string;
}): Promise<string> {
  if (!isTrustedConsentOrigin(params.origin)) {
    throwOAuthError(403, "invalid_origin");
  }

  const userId = await consentingUserId(params.headers);
  if (!userId) throwOAuthError(401, "unauthorized");

  const request = await getAuthorizationRequest(params.requestId);
  if (!request) throwOAuthError(404, "invalid_or_expired_request");

  const client = await getClient(request.clientId);
  if (!client?.redirectUris.includes(request.redirectUri)) {
    throwOAuthError(400, "invalid_client");
  }

  if (!params.decision.approved) {
    if (!(await consumeAuthorizationRequest(params.requestId)))
      throwOAuthError(404, "invalid_or_expired_request");
    return buildAuthorizationRedirect(request, { error: "access_denied" });
  }

  // A workspace's OAuth app works inside its workspace: only its members
  // may connect it, and changes only when its admins allow them.
  if (
    client.app &&
    !(await isWorkspaceMember(client.app.workspaceId, userId))
  ) {
    throwOAuthError(403, "not_a_member");
  }
  const write =
    params.decision.write === true && (client.app?.allowWrite ?? true);

  const code = await createAuthCode(
    {
      clientId: request.clientId,
      userId,
      codeChallenge: request.codeChallenge,
      redirectUri: request.redirectUri,
      resource: request.resource,
      audience: client.app ? "app" : resourceAudience(request.resource),
      // The person's choice, whatever the client asked for.
      write,
      clientName: client.clientName,
      clientHost: client.metadataHost,
    },
    params.requestId,
  );
  await publishEvent("mcp.authorization_code_issued", {
    clientId: request.clientId,
    userId,
    redirectUri: request.redirectUri,
  });
  if (client.app) {
    await auditOAuthAppAuthorized({
      clientId: request.clientId,
      userId,
      write,
    });
  }
  return buildAuthorizationRedirect(request, { code });
}
