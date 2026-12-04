import { auth } from "../auth";
import { handleScimRequest } from "../identity/scim-http";
import {
  connectionIdentity,
  connectionWorkspaces,
} from "../mcp/connection-reads";
import { findLegacyMcpSession, verifyMcpCallToken } from "../mcp/tokens";
import { gateSharedDeviceAuthRequest } from "../shared-device/auth-gate";
import {
  isMcpCallToken,
  isMcpClientToken,
  isMcpCredential,
} from "./mcp-oauth-token";
import { verifyApiKey } from "./verify-api-key";

const GET_SESSION_ROUTE = "/api/auth/get-session";

/**
 * API keys and MCP connections are made to be handed to other tools, so a
 * leaked one must not become the account. On Better Auth's routes (sign-in,
 * account, email, two-factor, key and workspace management) they may only
 * read who they belong to, which the MCP "who am I" tools need.
 */
const DELEGATED_CREDENTIAL_ROUTES = new Set([
  GET_SESSION_ROUTE,
  "/api/auth/organization/list",
]);

function delegatedCredentialAllowed(request: Request): boolean {
  return (
    request.method === "GET" &&
    DELEGATED_CREDENTIAL_ROUTES.has(new URL(request.url).pathname)
  );
}

function refused(message: string): Response {
  return new Response(message, {
    status: 403,
    headers: { "content-type": "text/plain; charset=UTF-8" },
  });
}

/**
 * Refuses an API key outside the read-only routes above. Scoped keys (read
 * only, chosen areas or projects) are for the REST API alone: Better Auth
 * would turn them into a full session of their owner.
 */
async function refuseApiKey(
  request: Request,
  key: string,
): Promise<Response | null> {
  if (!delegatedCredentialAllowed(request)) {
    return refused("API keys can't be used for account or sign-in actions");
  }
  const verified = await verifyApiKey(key);
  if (!verified?.key.scoped) return null;
  return refused("This API key is limited to the REST API");
}

/**
 * An MCP or A2A connection on an auth route. It never reaches Better Auth,
 * which would treat a token as a session: the two reads above are answered
 * here, for the handlers' call token (or a legacy connection token), and
 * everything else is refused. A client's own access or refresh token is
 * refused on every route.
 */
async function answerMcpConnection(
  request: Request,
  token: string,
): Promise<Response> {
  if (isMcpClientToken(token) || !delegatedCredentialAllowed(request)) {
    return refused(
      "MCP connections can't be used for account or sign-in actions",
    );
  }
  const userId = isMcpCallToken(token)
    ? (await verifyMcpCallToken(token))?.userId
    : (await findLegacyMcpSession(token))?.user.id;
  const body = !userId
    ? null
    : new URL(request.url).pathname === GET_SESSION_ROUTE
      ? await connectionIdentity(userId)
      : await connectionWorkspaces(userId);
  if (!body) {
    return Response.json({ message: "Unauthorized" }, { status: 401 });
  }
  return Response.json(body, { headers: { "cache-control": "no-store" } });
}

/**
 * A SCIM DELETE has no body, but identity providers may send their content type
 * on every call. Better Auth parses whatever a JSON content type announces, so
 * the empty stream would answer 400 and the person would never be removed.
 */
function withoutScimDeleteBody(request: Request): Request {
  if (request.method !== "DELETE") return request;
  return new Request(request.url, {
    method: "DELETE",
    headers: request.headers,
  });
}

/**
 * Hands a request to Better Auth. A Bearer token that is not a session is
 * treated as an API key: it moves to x-api-key, the header the API key plugin
 * reads, and the Authorization header is dropped. Left in place, the bearer
 * plugin would read the key as a session token, and get-session would answer
 * null for it.
 */
export async function forwardToAuth(request: Request): Promise<Response> {
  // Identity providers send their own bearer token, which is neither a session
  // nor an API key; the SCIM plugin checks it.
  if (new URL(request.url).pathname.startsWith("/api/auth/scim/v2/")) {
    return handleScimRequest(withoutScimDeleteBody(request), (scimRequest) =>
      auth.handler(scimRequest),
    );
  }

  // A person unlocked on a shared device reaches only a few account reads
  // (shared-device/auth-gate.ts).
  const deviceAnswer = await gateSharedDeviceAuthRequest(request, (forwarded) =>
    auth.handler(forwarded),
  );
  if (deviceAnswer) return deviceAnswer;

  const bearerToken = request.headers
    .get("authorization")
    ?.match(/^Bearer\s+(\S+)$/i)?.[1];
  // Before anything else, so no other header on the request changes it.
  if (bearerToken && isMcpCredential(bearerToken)) {
    return answerMcpConnection(request, bearerToken);
  }

  const apiKeyHeader = request.headers.get("x-api-key")?.trim();
  if (apiKeyHeader) {
    const refusal = await refuseApiKey(request, apiKeyHeader);
    if (refusal) return refusal;
  }

  if (!bearerToken || apiKeyHeader) {
    return auth.handler(request);
  }

  // Preserve Better Auth bearer session tokens on auth routes.
  const session = await auth.api.getSession({ headers: request.headers });
  if (session?.session && session.user) {
    return auth.handler(request);
  }

  const refusal = await refuseApiKey(request, bearerToken);
  if (refusal) return refusal;

  const headers = new Headers(request.headers);
  headers.set("x-api-key", bearerToken);
  headers.delete("authorization");
  return auth.handler(new Request(request, { headers }));
}
