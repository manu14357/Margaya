import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { clientIp } from "../public-board/limits";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { createRateLimiter } from "../utils/rate-limit";

export const OAUTH_BODY_BYTES = 32 * 1024;
export const OAUTH_URL_BYTES = 8 * 1024;
const checkBody = boundedRequestBody(OAUTH_BODY_BYTES);

const checkRequestBounds: MiddlewareHandler = async (c, next) => {
  if (Buffer.byteLength(c.req.url) > OAUTH_URL_BYTES) {
    throw new HTTPException(414, { message: "OAuth URL is too long" });
  }
  return checkBody(c, next);
};

export const OAUTH_MAX_IN_FLIGHT = 16;

// Registration needs no sign-in and every call stores a client for 30 days,
// so it is limited per address and for the whole server. An MCP app
// registers once when it is first connected.
export const REGISTRATIONS_PER_IP_PER_HOUR = 20;
export const REGISTRATIONS_PER_HOUR = 500;
const registrationsPerIp = createRateLimiter({
  name: "mcp-oauth-register-ip",
  windowSeconds: 60 * 60,
  max: REGISTRATIONS_PER_IP_PER_HOUR,
});
const registrationsTotal = createRateLimiter({
  name: "mcp-oauth-register-all",
  windowSeconds: 60 * 60,
  max: REGISTRATIONS_PER_HOUR,
});

/** Seconds until another registration is allowed, or null when it is now. */
async function registrationWait(ip: string): Promise<number | null> {
  for (const [limiter, subject] of [
    [registrationsPerIp, ip],
    [registrationsTotal, "all"],
  ] as const) {
    const decision = await limiter.consume(subject);
    if (decision && !decision.allowed) return decision.retryAfter;
  }
  return null;
}
const activeRequests = { registration: 0, authorization: 0, token: 0 };

export const oauthRequestBounds: MiddlewareHandler = async (c, next) => {
  const group = c.req.path.endsWith("/register")
    ? "registration"
    : c.req.path.endsWith("/token") || c.req.path.endsWith("/revoke")
      ? "token"
      : "authorization";
  if (activeRequests[group] >= OAUTH_MAX_IN_FLIGHT) {
    void c.req.raw.body?.cancel().catch(() => {});
    return c.json({ error: "temporarily_unavailable" }, 429, {
      "Retry-After": "1",
      "Cache-Control": "no-store",
    });
  }
  activeRequests[group]++;
  try {
    if (group !== "registration") return await checkRequestBounds(c, next);
    // The small body is read (with its deadline) before the limit is
    // counted, so a stalled client is still cut off on time.
    return await checkRequestBounds(c, async () => {
      const wait = await registrationWait(clientIp(c));
      if (wait !== null) {
        c.res = c.json({ error: "temporarily_unavailable" }, 429, {
          "Retry-After": String(wait),
          "Cache-Control": "no-store",
        });
        return;
      }
      await next();
    });
  } finally {
    activeRequests[group]--;
  }
};
