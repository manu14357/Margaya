import type { Context } from "hono";
import { auth } from "../auth";
import { handleScimRequest } from "../identity/scim-http";
import {
  connectionIdentity,
  connectionWorkspaces,
} from "../mcp/connection-reads";
import { findLegacyMcpSession, verifyMcpCallToken } from "../mcp/tokens";
import { gateSharedDeviceAuthRequest } from "../shared-device/auth-gate";
import { handleAuthRequest } from "./auth-request";
import { admitApiKey } from "./authenticate-api-request";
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

/** The two reads above, answered here instead of through a session. */
async function answerOwnerRead(
  request: Request,
  userId: string | null | undefined,
  projectIds?: string[] | null,
): Promise<Response> {
  const body = !userId
    ? null
    : new URL(request.url).pathname === GET_SESSION_ROUTE
      ? await connectionIdentity(userId)
      : await connectionWorkspaces(userId, projectIds);
  if (!body) {
    return Response.json({ message: "Unauthorized" }, { status: 401 });
  }
  return Response.json(body, { headers: { "cache-control": "no-store" } });
}

/**
 * Refuses an API key outside the read-only routes above. A scoped key (read
 * only, chosen areas or projects) never reaches Better Auth, which would turn
 * it into a full session of its owner: the two reads are answered here. The
 * key's rate limit and required two-factor hold as on every other route.
 */
async function answerApiKey(
  c: Context,
  request: Request,
  key: string,
): Promise<Response | null> {
  if (!delegatedCredentialAllowed(request)) {
    return refused("API keys can't be used for account or sign-in actions");
  }
  const verified = await verifyApiKey(key);
  if (!verified) return null;
  await admitApiKey(c, verified.key.id, verified.key.userId);
  if (!verified.key.scoped) return null;
  const { userId, projectIds } = verified.key;
  return answerOwnerRead(request, userId, projectIds);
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
  return answerOwnerRead(request, userId);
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
export async function forwardToAuth(c: Context): Promise<Response> {
  const request = c.req.raw;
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
    const answer = await answerApiKey(c, request, apiKeyHeader);
    if (answer) return answer;
  }

  if (!bearerToken || apiKeyHeader) {
    return handleAuthRequest(request);
  }

  // Preserve Better Auth bearer session tokens on auth routes.
  const session = await auth.api.getSession({ headers: request.headers });
  if (session?.session && session.user) {
    return handleAuthRequest(request);
  }

  const answer = await answerApiKey(c, request, bearerToken);
  if (answer) return answer;

  const headers = new Headers(request.headers);
  headers.set("x-api-key", bearerToken);
  headers.delete("authorization");
  return handleAuthRequest(new Request(request, { headers }));
}
