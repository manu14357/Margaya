import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import { isMcpOAuthToken } from "./mcp-oauth-token";

/**
 * Sensitive account operations cannot inherit the owner's privileges from an
 * API key, or from the token an MCP client was given: both are made to be
 * pasted into other tools, so they never reach account or key management.
 */
export async function requireUserSession(c: Context, next: Next) {
  const session = c.get("session") as { token?: string } | null;
  if (
    c.get("apiKey") ||
    !session ||
    !c.get("user") ||
    isMcpOAuthToken(session.token)
  ) {
    throw new HTTPException(403, { message: "A user session is required" });
  }
  c.header("Cache-Control", "no-store");
  return next();
}
