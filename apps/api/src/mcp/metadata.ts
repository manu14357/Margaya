import { docsUrl } from "../utils/docs-url";
import { MCP_SCOPE_READ, MCP_SCOPES, MCP_WRITE_SCOPE_STRING } from "./scopes";
import type { McpResource } from "./tokens";

// OAuth discovery documents for the protected resources Margaya serves to
// agents (the MCP endpoint and the A2A endpoint), and the resource indicator
// check (RFC 8707) the authorization endpoints share.

/** The API's public origin, without a trailing /api. */
export function publicApiOrigin(): string {
  return (process.env.MARGAYA_API_URL || "http://localhost:1337")
    .replace(/\/api\/?$/, "")
    .replace(/\/+$/, "");
}

/** The authorization server's issuer identifier (RFC 8414, RFC 9207). */
export function oauthIssuer(baseUrl = publicApiOrigin()): string {
  return `${baseUrl}/api`;
}

// Paths a client may name as the resource it wants a token for.
const RESOURCE_PATHS = new Set(["", "/api", "/api/mcp", "/api/a2a"]);

/**
 * Whether `value` is a valid resource indicator for this instance: an
 * absolute URL without a fragment whose path is one of Margaya's protected
 * resources. The origin is not compared, so a deployment whose public URL is
 * configured differently from what clients see keeps working; a token only
 * ever works on the instance that issued it.
 */
export function isMargayaResource(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.hash || url.username || url.password) return false;
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    return RESOURCE_PATHS.has(url.pathname.replace(/\/+$/, ""));
  } catch {
    return false;
  }
}

/**
 * The endpoint a token is for (its audience). Only a resource indicator
 * naming the A2A endpoint gives an A2A token; a request that names the MCP
 * endpoint, the instance, or nothing (older clients) gets a token for the
 * MCP endpoint. Never one that works at both.
 */
export function resourceAudience(value: string | undefined): McpResource {
  if (!value) return "mcp";
  try {
    return new URL(value).pathname.replace(/\/+$/, "") === "/api/a2a"
      ? "a2a"
      : "mcp";
  } catch {
    return "mcp";
  }
}

/** Where a client finds the protected resource metadata of an endpoint. */
export function resourceMetadataUrl(
  resource: McpResource,
  baseUrl = publicApiOrigin(),
): string {
  // Under /api, so it also resolves where only /api reaches the API.
  return `${baseUrl}/api/.well-known/oauth-protected-resource/api/${resource}`;
}

function quoted(value: string): string {
  return `"${value.replace(/[\\"]/g, "")}"`;
}

/**
 * The WWW-Authenticate value of a 401 or 403 (RFC 6750, RFC 9728): where
 * the metadata is and which scope to ask for. A new connection is asked for
 * read access only; `insufficient_scope` tells a read-only client to come
 * back with write access (step-up), which the person approves again.
 */
export function bearerChallenge(
  resource: McpResource,
  problem?: "invalid_token" | "insufficient_scope",
): string {
  const parts = [
    ...(problem ? [`error=${quoted(problem)}`] : []),
    `scope=${quoted(problem === "insufficient_scope" ? MCP_WRITE_SCOPE_STRING : MCP_SCOPE_READ)}`,
    `resource_metadata=${quoted(resourceMetadataUrl(resource))}`,
    ...(problem === "insufficient_scope"
      ? [
          `error_description=${quoted("This connection is read-only. Ask for write access to make changes.")}`,
        ]
      : []),
  ];
  return `Bearer ${parts.join(", ")}`;
}

/** Protected resource metadata (RFC 9728) for /api/mcp or /api/a2a. */
export function protectedResourceMetadata(
  baseUrl: string,
  resource: McpResource,
) {
  return {
    resource: `${baseUrl}/api/${resource}`,
    authorization_servers: [oauthIssuer(baseUrl)],
    scopes_supported: [...MCP_SCOPES],
    bearer_methods_supported: ["header"],
    resource_name: resource === "mcp" ? "Margaya MCP" : "Margaya A2A",
    resource_documentation: docsUrl(`/core/integrations/${resource}`),
  };
}

/** Authorization server metadata (RFC 8414). */
export function authorizationServerMetadata(baseUrl: string) {
  return {
    issuer: oauthIssuer(baseUrl),
    authorization_endpoint: `${baseUrl}/api/mcp/authorize`,
    token_endpoint: `${baseUrl}/api/mcp/token`,
    registration_endpoint: `${baseUrl}/api/mcp/register`,
    revocation_endpoint: `${baseUrl}/api/mcp/revoke`,
    scopes_supported: [...MCP_SCOPES],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    // Public clients (MCP apps) use PKCE and single-use refresh tokens with
    // no secret; a workspace's OAuth app also sends its client secret.
    token_endpoint_auth_methods_supported: [
      "none",
      "client_secret_basic",
      "client_secret_post",
    ],
    revocation_endpoint_auth_methods_supported: [
      "none",
      "client_secret_basic",
      "client_secret_post",
    ],
    service_documentation: docsUrl("/core/integrations/mcp"),
    // The authorization response carries `iss` (RFC 9207).
    authorization_response_iss_parameter_supported: true,
    // An https client_id names the client's metadata document (MCP
    // 2026-07-28); registration_endpoint stays for older clients.
    client_id_metadata_document_supported: true,
  };
}
