import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { isMalformedApiKey } from "./format";

/**
 * Answers 401 for a credential that starts with mgy_ and can't be a key
 * (format.ts): a mistyped or cut-off key is refused before any route,
 * session lookup or database query sees it.
 */
export function refuseMalformedApiKeys(): MiddlewareHandler {
  return async (c, next) => {
    const bearer = c.req
      .header("authorization")
      ?.match(/^Bearer\s+(\S+)$/i)?.[1];
    const header = c.req.header("x-api-key")?.trim();
    if (
      (bearer && isMalformedApiKey(bearer)) ||
      (header && isMalformedApiKey(header))
    ) {
      throw new HTTPException(401, { message: "Unauthorized" });
    }
    await next();
  };
}
