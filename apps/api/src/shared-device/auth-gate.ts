import { APIError } from "better-auth/api";
import { auth } from "../auth";
import {
  carriesDeviceSessionToken,
  mayCarryBearer,
  mayCarrySession,
  resolveSharedDeviceSession,
} from "./session";
import { isDeviceSessionToken } from "./tokens";

// Better Auth's own routes for a device session. Its session is a real
// Better Auth session, so without this gate it could change the account,
// mint API keys, approve a desktop or MCP sign-in, or manage workspaces.
// It may read itself, sign out (lock), switch person, and read its one
// workspace, which the web app needs; everything else is refused.

const AUTH_PREFIX = "/api/auth";
// Organization reads the app makes, answered only for the device's workspace.
const WORKSPACE_READS = new Set([
  "/organization/get-full-organization",
  "/organization/list-members",
  "/organization/get-active-member",
  "/organization/get-active-member-role",
]);

function refused(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: {
      "content-type": "text/plain; charset=UTF-8",
      "cache-control": "no-store",
    },
  });
}

type FoundSession = {
  session: { id: string; token: string };
  user: { id: string };
};

/**
 * The session Better Auth itself would see in the request's cookie or Bearer
 * token, never refreshed. An API key is left out: it is not a session, and
 * looking it up would count against its rate limit. Undefined when the lookup
 * failed for another reason than the credential.
 */
async function readSession(
  headers: Headers,
): Promise<FoundSession | null | undefined> {
  const own = new Headers(headers);
  own.delete("x-api-key");
  try {
    const found = await auth.api.getSession({
      headers: own,
      query: { disableRefresh: true },
    });
    return found?.session && found.user ? found : null;
  } catch (error) {
    return error instanceof APIError ? null : undefined;
  }
}

function withQuery(request: Request, name: string, value: string): Request {
  const url = new URL(request.url);
  url.searchParams.set(name, value);
  return new Request(url, request);
}

/**
 * Answers a Better Auth request that carries a device session, or returns
 * null to let it through unchanged (requests without one, and the
 * shared-device routes themselves).
 */
export async function gateSharedDeviceAuthRequest(
  request: Request,
  forward: (request: Request) => Promise<Response>,
): Promise<Response | null> {
  const headers = request.headers;
  const path = new URL(request.url).pathname.slice(AUTH_PREFIX.length);
  const method = request.method.toUpperCase();
  // The shared-device routes check the device themselves, and signing out
  // only ends the session.
  if (path.startsWith("/shared-device/")) return null;
  if (method === "POST" && path === "/sign-out") return null;

  const claimsDevice = carriesDeviceSessionToken(headers);
  if (!claimsDevice && !mayCarrySession(headers)) return null;
  // Decided on the session Better Auth resolves, not on how the cookie or
  // token reads here: a quoted or encoded value must not slip past.
  const session = await readSession(headers);
  if (session === undefined) return refused(503, "Service Unavailable");
  if (!claimsDevice && !isDeviceSessionToken(session?.session.token)) {
    return null;
  }

  // A device session is a cookie of its device's browser, never a token.
  if (mayCarryBearer(headers) || headers.has("x-api-key")) {
    return refused(401, "Unauthorized");
  }

  const device =
    session && isDeviceSessionToken(session.session.token)
      ? await resolveSharedDeviceSession({
          sessionId: session.session.id,
          userId: session.user.id,
          headers,
        })
      : null;
  if (method === "GET" && path === "/get-session") {
    // A session that no longer holds reads as signed out.
    if (!device) {
      return Response.json(null, { headers: { "cache-control": "no-store" } });
    }
    return forward(withQuery(request, "disableRefresh", "true"));
  }
  if (!device) return refused(401, "Unauthorized");

  if (method === "GET" && path === "/organization/list") {
    const response = await forward(request);
    if (!response.ok) return response;
    const list = (await response.json().catch(() => [])) as unknown;
    const mine = Array.isArray(list)
      ? list.filter(
          (entry) => (entry as { id?: unknown })?.id === device.workspaceId,
        )
      : [];
    return Response.json(mine, { headers: { "cache-control": "no-store" } });
  }

  if (method === "GET" && WORKSPACE_READS.has(path)) {
    const query = new URL(request.url).searchParams;
    const named = query.get("organizationId");
    if (
      query.has("organizationSlug") ||
      (named && named !== device.workspaceId)
    ) {
      return refused(403, "Not available on a shared device");
    }
    return forward(request);
  }

  if (method === "POST" && path === "/organization/set-active") {
    const body = (await request
      .clone()
      .json()
      .catch(() => null)) as { organizationId?: unknown } | null;
    if (body?.organizationId === device.workspaceId) return forward(request);
    return refused(403, "Not available on a shared device");
  }

  return refused(403, "Not available on a shared device");
}
