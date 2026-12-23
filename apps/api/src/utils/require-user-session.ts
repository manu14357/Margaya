import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import { isMcpOAuthToken } from "./mcp-oauth-token";

/** Whether a signed-in person makes the request, not a key or a connection. */
export function isUserSession(c: Context): boolean {
  const session = c.get("session") as { token?: string } | null;
  return Boolean(
    !c.get("apiKey") &&
      session &&
      c.get("user") &&
      !isMcpOAuthToken(session.token),
  );
}

/**
 * Sensitive account operations cannot inherit the owner's privileges from an
 * API key, or from an MCP or A2A connection: both are made to be handed to
 * other tools, so they never reach account or key management. A connection
 * arrives as a scoped key (utils/authenticate-api-request.ts); a legacy
 * connection token is a session and is told apart by its prefix.
 */
export async function requireUserSession(c: Context, next: Next) {
  if (!isUserSession(c)) {
    throw new HTTPException(403, { message: "A user session is required" });
  }
  c.header("Cache-Control", "no-store");
  return next();
}
