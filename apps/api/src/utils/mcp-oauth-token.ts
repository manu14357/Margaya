/**
 * Access tokens issued to MCP clients by the OAuth flow (mcp/oauth.ts) are
 * session tokens with this prefix. They act as the user on the REST API, the
 * way the MCP tools need, but never on account, sign-in or key management:
 * a token pasted into an AI client must not be able to take the account.
 */
export const MCP_OAUTH_TOKEN_PREFIX = "mcpat_";

export function isMcpOAuthToken(token: string | null | undefined): boolean {
  return typeof token === "string" && token.startsWith(MCP_OAUTH_TOKEN_PREFIX);
}
