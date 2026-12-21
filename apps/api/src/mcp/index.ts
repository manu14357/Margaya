import { randomUUID } from "node:crypto";
import { McpServer as LegacyMcpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  isJsonContentType,
  isLegacyRequest,
} from "@modelcontextprotocol/server";
import { type Context, Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { auth } from "../auth";
import { apiRouter, createRoute, jsonResponse } from "../openapi";
import { clientIp } from "../public-board/limits";
import { isDeviceSessionToken } from "../shared-device/tokens";
import {
  isMcpCredential,
  isMcpOAuthToken,
  MCP_ACCESS_TOKEN_PREFIX,
} from "../utils/mcp-oauth-token";
import { createRateLimiter } from "../utils/rate-limit";
import { verifyApiKey } from "../utils/verify-api-key";
import {
  isOAuthAppClientId,
  verifyOAuthAppSecret,
} from "../workspace-security/oauth-apps";
import { mcpToolAnnotations } from "./annotations";
import {
  beginMcpAuthorization,
  decideMcpAuthorizationRequest,
  getMcpAuthorizationRequest,
  registerMcpClient,
} from "./controllers/oauth-consent";
import {
  authorizationServerMetadata,
  bearerChallenge,
  isMargayaResource,
  protectedResourceMetadata,
  publicApiOrigin,
  resourceAudience,
} from "./metadata";
import { createModernMcpHandler } from "./modern";
import { exchangeCode } from "./oauth";
import { oauthRequestBounds } from "./request-bounds";
import {
  authorizationDecisionResponseSchema,
  authorizationDecisionSchema,
  authorizationQuerySchema,
  authorizationRequestParamSchema,
  authorizationRequestResponseSchema,
  clientRegistrationResponseSchema,
  clientRegistrationSchema,
  oauthErrorSchema,
} from "./schemas";
import { handleTaskRequest, TASK_METHODS } from "./tasks";
import {
  findLegacyMcpSession,
  type IssuedTokens,
  type McpResource,
  mintMcpCallToken,
  refreshMcpGrant,
  revokeMcpToken,
  verifyMcpAccessToken,
} from "./tokens";
import { registerMcpTools, toMcpToolRegistrar } from "./tools";

const publicApiUrl = publicApiOrigin();
const internalApiUrl = (
  process.env.MARGAYA_INTERNAL_API_URL || "http://127.0.0.1:1337"
)
  .replace(/\/api\/?$/, "")
  .replace(/\/+$/, "");

type McpSession = {
  transport: WebStandardStreamableHTTPServerTransport;
  userId: string;
  // The credential the session was opened with; another credential of the
  // same user (say, a narrower API key) must not borrow it.
  owner: string;
  // Set for an OAuth connection, whose call token is made once per session.
  expiresAt?: number;
};

const sessions = new Map<string, McpSession>();

// How long a handshake-era session of an OAuth connection lasts. Its tools
// keep one call token, which works only while the client keeps a live
// access token, so this is a ceiling, not the session's real lifetime.
const CONNECTION_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

function createMcpServerForUser(token: string): LegacyMcpServer {
  const server = new LegacyMcpServer({
    name: "margaya-mcp",
    version: "1.0.0",
  });
  registerMcpTools(toMcpToolRegistrar(server), internalApiUrl, token);
  return server;
}

export type McpCredential = {
  userId: string;
  /** What the tools call the API with; never an OAuth access token. */
  token: string;
  apiKeyId?: string;
  /** Set for an OAuth connection: its grant and whether it may write. */
  connection?: { grantId: string; write: boolean };
};

/**
 * Resolves the caller of the MCP or A2A endpoint:
 * - an OAuth access token issued for this endpoint (mcp/tokens.ts). The
 *   tools then call the API with a short-lived call token of the same
 *   connection, so the access token itself is never accepted by the API;
 * - an API key (as `Authorization: Bearer <key>` or `x-api-key`), which the
 *   tools use as it is, so it keeps exactly its own permissions;
 * - a bearer session token, including a legacy connection token.
 */
export async function authenticateMcpRequest(
  req: Request,
  resource: McpResource,
): Promise<McpCredential | null> {
  const authHeader = req.headers.get("authorization");
  const bearer = authHeader?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const apiKeyHeader = req.headers.get("x-api-key")?.trim();
  // A malformed Bearer header is refused, as on the REST API.
  if (authHeader && /^Bearer(\s|$)/i.test(authHeader) && !bearer) return null;

  const token = bearer ?? apiKeyHeader;
  if (!token) return null;
  // A shared device's session stays on its device (shared-device/).
  if (isDeviceSessionToken(token)) return null;

  if (isMcpCredential(token)) {
    // Tokens travel in the Authorization header only.
    if (!bearer) return null;
    if (bearer.startsWith(MCP_ACCESS_TOKEN_PREFIX)) {
      const access = await verifyMcpAccessToken(bearer, resource);
      if (!access) return null;
      const connection = { grantId: access.grantId, write: access.write };
      return {
        userId: access.userId,
        token: mintMcpCallToken(connection),
        connection,
      };
    }
    if (isMcpOAuthToken(bearer)) {
      const legacy = await findLegacyMcpSession(bearer);
      return legacy ? { userId: legacy.user.id, token: bearer } : null;
    }
    // A refresh token, or a call token, which no client ever holds.
    return null;
  }

  const apiKey = await verifyApiKey(token);
  if (apiKey?.valid && apiKey.key.userId) {
    return { userId: apiKey.key.userId, token, apiKeyId: apiKey.key.id };
  }
  if (!bearer) return null;

  const headers = new Headers();
  headers.set("authorization", `Bearer ${bearer}`);
  const session = await auth.api.getSession({ headers });

  if (!session?.user?.id) return null;
  return { userId: session.user.id, token: bearer };
}

/** The 401 of the MCP and A2A endpoints, with where and what to ask for. */
export function unauthorizedResponse(
  req: Request,
  resource: McpResource,
): Response {
  const presented =
    req.headers.has("authorization") || req.headers.has("x-api-key");
  return Response.json(
    {
      error: "invalid_token",
      error_description: "Missing or invalid token",
    },
    {
      status: 401,
      headers: {
        "WWW-Authenticate": bearerChallenge(
          resource,
          presented ? "invalid_token" : undefined,
        ),
      },
    },
  );
}

/**
 * The 403 a read-only connection gets for a write: the client asks for
 * write access and the person approves it again (step-up).
 */
export function insufficientScopeResponse(resource: McpResource): Response {
  return Response.json(
    {
      error: "insufficient_scope",
      error_description:
        "This connection is read-only. Ask for write access to make changes.",
    },
    {
      status: 403,
      headers: {
        "WWW-Authenticate": bearerChallenge(resource, "insufficient_scope"),
      },
    },
  );
}

const WRITE_TASK_METHODS = new Set(["tasks/update", "tasks/cancel"]);

/** Whether an MCP request would change something: a write tool or task method. */
async function requestWrites(req: Request): Promise<boolean> {
  if (req.method !== "POST") return false;
  let body: unknown;
  try {
    body = await req.clone().json();
  } catch {
    return false;
  }
  return (Array.isArray(body) ? body : [body]).some((message) => {
    if (!message || typeof message !== "object") return false;
    const { method, params } = message as {
      method?: unknown;
      params?: { name?: unknown };
    };
    if (typeof method !== "string") return false;
    if (WRITE_TASK_METHODS.has(method)) return true;
    return (
      method === "tools/call" &&
      // An unknown tool counts as a write, as in the annotations.
      !mcpToolAnnotations(typeof params?.name === "string" ? params.name : "")
        .readOnlyHint
    );
  });
}

/** A JSON-RPC request for a Tasks-extension method, or null. */
async function taskMethodMessage(
  req: Request,
): Promise<{ id?: unknown; method: string; params?: unknown } | null> {
  const method = req.headers.get("mcp-method");
  // The 2026-07-28 transport names the method in a header; check the body
  // only when it says this is a task method.
  if (!method || !TASK_METHODS.has(method)) return null;
  try {
    const body = (await req.clone().json()) as {
      jsonrpc?: unknown;
      method?: unknown;
      id?: unknown;
      params?: unknown;
    };
    if (body?.jsonrpc !== "2.0" || typeof body.method !== "string") return null;
    if (!TASK_METHODS.has(body.method)) return null;
    return { id: body.id, method: body.method, params: body.params };
  } catch {
    return null;
  }
}

const mcp = apiRouter();
for (const path of [
  "/mcp/register",
  "/mcp/authorize",
  "/mcp/authorize/request/*",
  "/mcp/token",
  "/mcp/revoke",
]) {
  mcp.use(path, oauthRequestBounds);
}

const jsonError = (description: string) =>
  jsonResponse(description, oauthErrorSchema);

// OAuth clients parse validation failures, so these routes answer with the
// RFC 6749 / RFC 7591 JSON error shape instead of the router's text default.
type ValidationResult = { success: boolean; error?: { issues: unknown[] } };

const oauthValidationHook =
  (error: "invalid_request" | "invalid_client_metadata") =>
  (result: ValidationResult): undefined => {
    if (result.success) return;
    const issue = result.error?.issues[0] as
      | { path?: PropertyKey[]; message?: string }
      | undefined;
    const field = issue?.path?.map(String).join(".");
    throw new HTTPException(400, {
      res: Response.json(
        {
          error: field?.startsWith("redirect_uri")
            ? "invalid_redirect_uri"
            : error,
          error_description: issue
            ? `${field || "request"}: ${issue.message}`
            : "Invalid request",
        },
        { status: 400 },
      ),
    });
  };

const registerRoute = createRoute({
  method: "post",
  operationId: "registerMcpOAuthClient",
  path: "/mcp/register",
  tags: ["MCP"],
  summary: "Register MCP OAuth client",
  description:
    "Dynamically register a public OAuth client for the MCP endpoint. Public clients hold no secret, so authorization is protected by PKCE and an explicit consent step.",
  security: [],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: clientRegistrationSchema } },
    },
  },
  responses: {
    200: jsonResponse(
      "Registered OAuth client",
      clientRegistrationResponseSchema,
    ),
    400: jsonError("Invalid client metadata"),
  },
});

const authorizeRoute = createRoute({
  method: "get",
  operationId: "authorizeMcpOAuthClient",
  path: "/mcp/authorize",
  tags: ["MCP"],
  summary: "Start MCP authorization",
  description:
    "Begin an MCP OAuth authorization. Redirects the browser to the Margaya consent page, which then approves or denies the request.",
  security: [],
  request: { query: authorizationQuerySchema },
  responses: {
    302: { description: "Redirect to the Margaya consent page" },
    400: jsonError("Invalid authorization request"),
  },
});

const getAuthorizationRequestRoute = createRoute({
  method: "get",
  operationId: "getMcpAuthorizationRequest",
  path: "/mcp/authorize/request/{requestId}",
  tags: ["MCP"],
  summary: "Get consent request",
  description:
    "Get the client name and redirect URI for a pending consent request, so the consent page can show who is asking.",
  security: [],
  request: { params: authorizationRequestParamSchema },
  responses: {
    200: jsonResponse(
      "Authorization request details",
      authorizationRequestResponseSchema,
    ),
    400: jsonError("Invalid OAuth client"),
    404: jsonError("Unknown or expired authorization request"),
  },
});

const decideAuthorizationRequestRoute = createRoute({
  method: "post",
  operationId: "decideMcpAuthorizationRequest",
  path: "/mcp/authorize/request/{requestId}",
  tags: ["MCP"],
  summary: "Decide consent request",
  description:
    "Approve or deny a pending consent request and get the URL to send the browser back to.",
  request: {
    params: authorizationRequestParamSchema,
    body: {
      required: true,
      content: { "application/json": { schema: authorizationDecisionSchema } },
    },
  },
  responses: {
    200: jsonResponse(
      "OAuth client redirect",
      authorizationDecisionResponseSchema,
    ),
    400: jsonError("Invalid request or OAuth client"),
    401: jsonError("Authentication required"),
    403: jsonError("Untrusted request origin"),
    404: jsonError("Unknown or expired authorization request"),
  },
});

// Kept as a value so the consent routes' types reach AppType for the web client.
const mcpOAuthRoutes = mcp
  .openapi(
    registerRoute,
    async (c) => c.json(await registerMcpClient(c.req.valid("json")), 200),
    oauthValidationHook("invalid_client_metadata"),
  )
  .openapi(
    authorizeRoute,
    async (c) => c.redirect(await beginMcpAuthorization(c.req.valid("query"))),
    oauthValidationHook("invalid_request"),
  )
  .openapi(
    getAuthorizationRequestRoute,
    async (c) =>
      c.json(
        await getMcpAuthorizationRequest(c.req.valid("param").requestId),
        200,
      ),
    oauthValidationHook("invalid_request"),
  )
  .openapi(
    decideAuthorizationRequestRoute,
    async (c) => {
      const redirect = await decideMcpAuthorizationRequest({
        requestId: c.req.valid("param").requestId,
        decision: c.req.valid("json"),
        headers: c.req.raw.headers,
        origin: c.req.header("origin"),
      });
      return c.json({ redirect }, 200);
    },
    oauthValidationHook("invalid_request"),
  );

mcp.all("/mcp", async (c) => {
  const authResult = await authenticateMcpRequest(c.req.raw, "mcp");
  if (!authResult) return unauthorizedResponse(c.req.raw, "mcp");

  const { connection } = authResult;
  // Checked here as well as by the API, so the client gets a challenge it
  // can act on instead of a failed tool call.
  if (connection && !connection.write && (await requestWrites(c.req.raw))) {
    return insufficientScopeResponse("mcp");
  }
  // A connection's session follows its grant across refreshed access tokens.
  const owner = connection
    ? `grant:${connection.grantId}:${connection.write ? "write" : "read"}`
    : authResult.token;

  const sessionId = c.req.header("mcp-session-id");

  if (sessionId) {
    const existing = sessions.get(sessionId);
    if (existing?.expiresAt && existing.expiresAt <= Date.now()) {
      sessions.delete(sessionId);
      void existing.transport.close().catch(() => {});
      return c.json({ error: "Session not found" }, 404);
    }
    // A mismatched owner is reported as missing rather than forbidden so the
    // response cannot confirm that someone else's session id is valid.
    if (
      existing &&
      existing.userId === authResult.userId &&
      existing.owner === owner
    ) {
      return existing.transport.handleRequest(c.req.raw);
    }
    return c.json({ error: "Session not found" }, 404);
  }

  if (c.req.method !== "POST") {
    return c.json({ error: "Method not allowed" }, 405);
  }

  if (!isJsonContentType(c.req.header("content-type"))) {
    return c.json({ error: "Unsupported Media Type" }, 415);
  }

  if (!(await isLegacyRequest(c.req.raw.clone()))) {
    // The Tasks extension's methods have no SDK runtime; they are served
    // here, over the caller's agent runs (tasks.ts).
    const message = await taskMethodMessage(c.req.raw);
    if (message) {
      return c.json(
        await handleTaskRequest(message, authResult.token, internalApiUrl),
      );
    }
    const modern = createModernMcpHandler(authResult.token, internalApiUrl);
    return modern.fetch(c.req.raw);
  }

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
  });

  transport.onclose = () => {
    if (transport.sessionId) {
      sessions.delete(transport.sessionId);
    }
  };

  const server = createMcpServerForUser(
    connection
      ? mintMcpCallToken(connection, CONNECTION_SESSION_TTL_MS)
      : authResult.token,
  );
  await server.connect(transport);
  const response = await transport.handleRequest(c.req.raw);

  if (transport.sessionId) {
    sessions.set(transport.sessionId, {
      transport,
      userId: authResult.userId,
      owner,
      ...(connection
        ? { expiresAt: Date.now() + CONNECTION_SESSION_TTL_MS }
        : {}),
    });
  }

  return response;
});

/** The body of a token or revocation request: form-encoded, or JSON. */
async function oauthParams(
  c: Context,
): Promise<Record<string, unknown> | null> {
  try {
    if (
      (c.req.header("content-type") || "").includes(
        "application/x-www-form-urlencoded",
      )
    ) {
      return Object.fromEntries(new URLSearchParams(await c.req.text()));
    }
    const input: unknown = await c.req.json();
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return null;
    }
    return input as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * The request's parameters with the client's credentials from HTTP Basic
 * (RFC 6749 section 2.3.1), when sent that way. Null when the header and the
 * body name different clients.
 */
function withClientCredentials(
  params: Record<string, unknown>,
  authorization: string | undefined,
): Record<string, unknown> | null {
  const match = authorization?.match(/^Basic\s+([A-Za-z0-9+/=]+)$/i);
  if (!match?.[1]) return params;
  let id: string;
  let secret: string;
  try {
    const decoded = Buffer.from(match[1], "base64").toString("utf8");
    const colon = decoded.indexOf(":");
    if (colon < 0) return null;
    id = decodeURIComponent(decoded.slice(0, colon));
    secret = decodeURIComponent(decoded.slice(colon + 1));
  } catch {
    return null;
  }
  if (params.client_id !== undefined && params.client_id !== id) return null;
  return { ...params, client_id: id, client_secret: secret };
}

const appTokenRequests = createRateLimiter({
  name: "oauth-app-token-ip",
  windowSeconds: 60,
  max: 60,
});

/**
 * For a workspace OAuth app (workspace-security/oauth-apps.ts): a 401
 * invalid_client unless the request carries the app's current secret, or a
 * 429 past the per-address limit. Null for every other client.
 */
async function refuseAppClient(
  c: Context,
  clientId: string,
  secret: unknown,
): Promise<Response | null> {
  if (!isOAuthAppClientId(clientId)) return null;
  const decision = await appTokenRequests.consume(clientIp(c));
  if (decision && !decision.allowed) {
    return c.json({ error: "temporarily_unavailable" }, 429, {
      ...NO_STORE,
      "Retry-After": String(decision.retryAfter),
    });
  }
  if (
    !(await verifyOAuthAppSecret(
      clientId,
      typeof secret === "string" ? secret : undefined,
    ))
  ) {
    return c.json({ error: "invalid_client" }, 401, NO_STORE);
  }
  return null;
}

function isText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

// RFC 6749 section 5.1: token responses are never cached.
const NO_STORE = { "Cache-Control": "no-store", Pragma: "no-cache" };

function tokenResponse(tokens: IssuedTokens) {
  return {
    access_token: tokens.accessToken,
    token_type: "bearer",
    expires_in: tokens.expiresIn,
    refresh_token: tokens.refreshToken,
    scope: tokens.scope,
  };
}

mcp.post("/mcp/token", async (c) => {
  const body = await oauthParams(c);
  if (!body) return c.json({ error: "invalid_request" }, 400, NO_STORE);
  const params = withClientCredentials(body, c.req.header("authorization"));
  if (!params) return c.json({ error: "invalid_request" }, 400, NO_STORE);

  const { grant_type, client_id, resource } = params;
  // Metadata document clients use their document's URL as the id.
  if (!isText(client_id, 2048)) {
    return c.json({ error: "invalid_request" }, 400, NO_STORE);
  }
  // A workspace's OAuth app is a confidential client: its secret, every time.
  const appRefusal = await refuseAppClient(c, client_id, params.client_secret);
  if (appRefusal) return appRefusal;
  // RFC 8707: a named resource must be one of Margaya's.
  if (
    resource !== undefined &&
    (!isText(resource, 2048) || !isMargayaResource(resource))
  ) {
    return c.json({ error: "invalid_target" }, 400, NO_STORE);
  }

  if (grant_type === "refresh_token") {
    const { refresh_token, scope } = params;
    if (
      !isText(refresh_token, 256) ||
      (scope !== undefined && !isText(scope, 512))
    ) {
      return c.json({ error: "invalid_request" }, 400, NO_STORE);
    }
    const result = await refreshMcpGrant({
      refreshToken: refresh_token,
      clientId: client_id,
      scope,
      resource: resource === undefined ? undefined : resourceAudience(resource),
    });
    if (!result.ok) return c.json({ error: result.error }, 400, NO_STORE);
    return c.json(tokenResponse(result), 200, NO_STORE);
  }

  if (grant_type !== "authorization_code") {
    return c.json({ error: "unsupported_grant_type" }, 400, NO_STORE);
  }
  const { code, code_verifier, redirect_uri } = params;
  if (
    !isText(code, 128) ||
    !isText(code_verifier, 128) ||
    !isText(redirect_uri, 2048)
  ) {
    return c.json({ error: "invalid_request" }, 400, NO_STORE);
  }

  const tokens = await exchangeCode(
    code,
    client_id,
    code_verifier,
    redirect_uri,
    resource,
  );
  if (!tokens) return c.json({ error: "invalid_grant" }, 400, NO_STORE);
  return c.json(tokenResponse(tokens), 200, NO_STORE);
});

// RFC 7009. Revoking either token of a connection ends the connection. An
// unknown token, or one of another client, answers 200 as well.
mcp.post("/mcp/revoke", async (c) => {
  const body = await oauthParams(c);
  const params = body
    ? withClientCredentials(body, c.req.header("authorization"))
    : null;
  if (
    !params ||
    !isText(params.token, 256) ||
    !isText(params.client_id, 2048)
  ) {
    return c.json({ error: "invalid_request" }, 400, NO_STORE);
  }
  const appRefusal = await refuseAppClient(
    c,
    params.client_id,
    params.client_secret,
  );
  if (appRefusal) return appRefusal;
  await revokeMcpToken(params.token, params.client_id);
  return c.body(null, 200, NO_STORE);
});

for (const resource of ["mcp", "a2a"] as const) {
  mcp.get(`/.well-known/oauth-protected-resource/api/${resource}`, (c) =>
    c.json(protectedResourceMetadata(publicApiUrl, resource)),
  );
}

mcp.get("/.well-known/oauth-authorization-server/api", (c) =>
  c.json(authorizationServerMetadata(publicApiUrl)),
);

export default mcp;
export type McpOAuthRoutes = typeof mcpOAuthRoutes;

export function mcpWellKnownRoutes(baseUrl: string) {
  const wellKnown = new Hono();

  // A client that finds no path-specific document falls back to this one
  // (RFC 9728); it describes the MCP endpoint, the one such clients are for.
  wellKnown.get("/.well-known/oauth-protected-resource", (c) =>
    c.json(protectedResourceMetadata(baseUrl, "mcp")),
  );

  for (const resource of ["mcp", "a2a"] as const) {
    wellKnown.get(
      `/.well-known/oauth-protected-resource/api/${resource}`,
      (c) => c.json(protectedResourceMetadata(baseUrl, resource)),
    );
  }

  wellKnown.get("/.well-known/oauth-authorization-server/api", (c) =>
    c.json(authorizationServerMetadata(baseUrl)),
  );

  return wellKnown;
}
