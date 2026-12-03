/**
 * The credentials of an MCP or A2A connection (mcp/tokens.ts). None of them
 * is a sign-in: they never reach account, sign-in or key management, so a
 * token pasted into an AI client can't take the account.
 *
 * - access (`mgyo_`): what the client sends to /api/mcp or /api/a2a. Refused
 *   everywhere else.
 * - refresh (`mgyr_`): redeemed at the token endpoint only.
 * - call (`mgyi_`): made by the MCP and A2A handlers for their own calls to
 *   the API, never handed to a client.
 * - legacy (`mcpat_`): a session row issued before connections had their own
 *   tokens. Works until it expires and is never renewed.
 */
export const MCP_ACCESS_TOKEN_PREFIX = "mgyo_";
export const MCP_REFRESH_TOKEN_PREFIX = "mgyr_";
export const MCP_CALL_TOKEN_PREFIX = "mgyi_";
export const MCP_OAUTH_TOKEN_PREFIX = "mcpat_";

/** A legacy connection token (a session row). */
export function isMcpOAuthToken(token: string | null | undefined): boolean {
  return typeof token === "string" && token.startsWith(MCP_OAUTH_TOKEN_PREFIX);
}

export function isMcpCallToken(token: string | null | undefined): boolean {
  return typeof token === "string" && token.startsWith(MCP_CALL_TOKEN_PREFIX);
}

/** An access or refresh token: valid only at its own endpoint. */
export function isMcpClientToken(token: string | null | undefined): boolean {
  return (
    typeof token === "string" &&
    (token.startsWith(MCP_ACCESS_TOKEN_PREFIX) ||
      token.startsWith(MCP_REFRESH_TOKEN_PREFIX))
  );
}

/** Any credential of an MCP or A2A connection. */
export function isMcpCredential(token: string | null | undefined): boolean {
  return (
    isMcpOAuthToken(token) || isMcpCallToken(token) || isMcpClientToken(token)
  );
}
