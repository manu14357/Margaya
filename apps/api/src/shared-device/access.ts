import { eq } from "drizzle-orm";
import type { Context, MiddlewareHandler, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { sharedDeviceTable } from "../database/schema";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";

// An admin route on one device: its workspace comes from the device, so
// requireWorkspacePermission checks the right one. Unknown ids and devices
// of workspaces the caller isn't in read alike (404).
export function deviceAccess() {
  return async (c: Context, next: Next) => {
    const id = c.req.param("id");
    const [device] = id
      ? await db
          .select({ workspaceId: sharedDeviceTable.workspaceId })
          .from(sharedDeviceTable)
          .where(eq(sharedDeviceTable.id, id))
          .limit(1)
      : [];
    if (!device) throw new HTTPException(404, { message: "Device not found" });
    try {
      await validateWorkspaceAccess(c.get("userId"), device.workspaceId);
    } catch (error) {
      if (error instanceof HTTPException && error.status === 403) {
        throw new HTTPException(404, { message: "Device not found" });
      }
      throw error;
    }
    c.set("workspaceId", device.workspaceId);
    return next();
  };
}

/** How recent a sign-in must be to enroll a device or make a setup link. */
export const FRESH_SESSION_MS = 60 * 60_000;
export const FRESH_SESSION_MESSAGE = "Sign in again to set up a shared device.";

/**
 * A setup link makes a credential for the workspace, so it takes a person
 * who signed in within the hour: not an API key, an MCP or A2A connection, a
 * shared device, or a session left open for days. Runs after
 * requireUserSession.
 */
export async function requireFreshSession(c: Context, next: Next) {
  const session = c.get("session") as { createdAt?: Date | string } | null;
  const created = session?.createdAt ? new Date(session.createdAt) : null;
  if (
    c.get("apiKey") ||
    !created ||
    Number.isNaN(created.getTime()) ||
    Date.now() - created.getTime() > FRESH_SESSION_MS
  ) {
    throw new HTTPException(403, { message: FRESH_SESSION_MESSAGE });
  }
  return next();
}

/**
 * A session-only read that a person unlocked on a shared device needs too
 * (their permissions in the device's workspace, which the device's ceiling
 * already narrows). Everything else gets `guard` unchanged.
 */
export function orSharedDevice(guard: MiddlewareHandler): MiddlewareHandler {
  return async (c, next) => {
    const apiKey = c.get("apiKey") as { sharedDevice?: unknown } | undefined;
    if (apiKey?.sharedDevice && c.get("session") && c.get("user")) {
      c.header("Cache-Control", "no-store");
      return next();
    }
    return guard(c, next);
  };
}
