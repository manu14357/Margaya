import {
  and,
  eq,
  inArray,
  like,
  lt,
  notExists,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { auditContext } from "../audit-log/context";
import db from "../database";
import {
  floorOperatorTable,
  sessionTable,
  sharedDeviceSessionTable,
  sharedDeviceSettingsTable,
  sharedDeviceTable,
} from "../database/schema";
import { publishSessionsEnded } from "../ws/credentials";
import type { SharedDeviceRef } from "./scope";
import {
  DEVICE_SESSION_TOKEN_LIKE,
  hashSecret,
  isDeviceSecretShape,
  isDeviceSessionToken,
  sameDigest,
} from "./tokens";

// A person's session on a shared device is a Better Auth session whose token
// starts with DEVICE_SESSION_TOKEN_PREFIX, tied to its device by a
// shared_device_session row. It holds only together with the device's own
// cookie, only while the device is enrolled and the workspace allows shared
// devices, only while it is in use (idle minutes) and at most a shift long.
// Anything else ends it on the spot.

/** The longest a person stays unlocked on a device, however busy. */
export const DEVICE_SESSION_MAX_MS = 12 * 60 * 60_000;
/** Time for a request in flight when the idle lock is due. */
export const IDLE_GRACE_MS = 60_000;
/** How often use is written back, at most. */
const TOUCH_EVERY_MS = 15_000;

export const DEFAULT_IDLE_MINUTES = 2;
export const MIN_IDLE_MINUTES = 1;
export const MAX_IDLE_MINUTES = 60;

const DEFAULT_COOKIE = "better-auth.shared_device";
let deviceCookie = { name: DEFAULT_COOKIE } as {
  name: string;
  attributes?: Record<string, unknown>;
};

/** Set by the auth plugin, which knows Better Auth's cookie naming. */
export function setDeviceCookie(cookie: {
  name: string;
  attributes?: Record<string, unknown>;
}) {
  deviceCookie = cookie;
}

export function deviceCookieName(): string {
  return deviceCookie.name;
}

/**
 * The request's cookies, read exactly as Better Auth reads them (better-call's
 * parseCookies): the first cookie of a name wins, surrounding double quotes
 * are dropped, and a value is percent-decoded only when it decodes. Any
 * difference would let a cookie mean one thing here and another to Better
 * Auth.
 */
export function cookieValues(headers: Headers): Map<string, string> {
  const values = new Map<string, string>();
  const header = headers.get("cookie");
  if (!header) return values;
  let index = 0;
  while (index < header.length) {
    const eq = header.indexOf("=", index);
    if (eq === -1) break;
    let end = header.indexOf(";", index);
    if (end === -1) end = header.length;
    else if (end < eq) {
      index = header.lastIndexOf(";", eq - 1) + 1;
      continue;
    }
    const name = header.slice(index, eq).trim();
    if (!values.has(name)) {
      let value = header.slice(eq + 1, end).trim();
      if (value.codePointAt(0) === 34) value = value.slice(1, -1);
      values.set(name, tryDecode(value));
    }
    index = end + 1;
  }
  return values;
}

function tryDecode(value: string): string {
  if (!value.includes("%")) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Whether Better Auth's bearer plugin would read the Authorization header. */
export function mayCarryBearer(headers: Headers): boolean {
  const scheme = headers.get("authorization")?.slice(0, 7) ?? "";
  return scheme.toLowerCase() === "bearer ";
}

/**
 * Whether the request may carry a session at all: a session cookie, or an
 * Authorization header Better Auth's bearer plugin would read. Cheap, so
 * requests without one skip the session lookup.
 */
export function mayCarrySession(headers: Headers): boolean {
  if (mayCarryBearer(headers)) return true;
  for (const [name, value] of cookieValues(headers)) {
    if (name.endsWith(".session_token") && value) return true;
  }
  return false;
}

/** The device credential the request carries, if it has a valid shape. */
export function readDeviceSecret(headers: Headers): string | null {
  const value = cookieValues(headers).get(deviceCookieName()) ?? null;
  return isDeviceSecretShape(value) ? value : null;
}

/** The Bearer token as Better Auth's bearer plugin reads it, if any. */
function bearerToken(headers: Headers): string | null {
  if (!mayCarryBearer(headers)) return null;
  const token = headers.get("authorization")?.slice(7).trim() ?? "";
  return token ? tryDecode(token) : null;
}

/**
 * Whether the request names a device session's token, in the session cookie
 * (signed: "<token>.<signature>") or as a Bearer token, read the way Better
 * Auth reads them. A first, cheap reading: the auth gate and the API's
 * authentication decide on the session Better Auth resolves.
 */
export function carriesDeviceSessionToken(headers: Headers): boolean {
  if (isDeviceSessionToken(bearerToken(headers))) return true;
  for (const [name, value] of cookieValues(headers)) {
    if (name.endsWith(".session_token") && isDeviceSessionToken(value)) {
      return true;
    }
  }
  return false;
}

/**
 * Deletes the sessions matching `where` and closes their sockets. The rows go
 * through `db`, not Better Auth, so the socket check is published here.
 */
async function endSessionsWhere(where: SQL | undefined): Promise<number> {
  const ended = await db
    .delete(sessionTable)
    .where(
      inArray(
        sessionTable.id,
        db
          .select({ id: sharedDeviceSessionTable.sessionId })
          .from(sharedDeviceSessionTable)
          .where(where),
      ),
    )
    .returning({ userId: sessionTable.userId });
  for (const userId of new Set(ended.map((row) => row.userId))) {
    publishSessionsEnded(userId);
  }
  return ended.length;
}

/** Ends device sessions: of a device, a person, or a person in a workspace. */
export function endSharedDeviceSessions(filter: {
  deviceId?: string;
  userId?: string;
  workspaceId?: string;
}): Promise<number> {
  const conditions = [
    filter.deviceId
      ? eq(sharedDeviceSessionTable.deviceId, filter.deviceId)
      : undefined,
    filter.userId
      ? eq(sharedDeviceSessionTable.userId, filter.userId)
      : undefined,
    filter.workspaceId
      ? eq(sharedDeviceSessionTable.workspaceId, filter.workspaceId)
      : undefined,
  ].filter(Boolean) as SQL[];
  // Never everything at once by mistake.
  if (conditions.length === 0) return Promise.resolve(0);
  return endSessionsWhere(and(...conditions));
}

/** Ends one session, device-bound or not, and closes its sockets. */
export async function endSession(sessionId: string, userId: string) {
  await db.delete(sessionTable).where(eq(sessionTable.id, sessionId));
  publishSessionsEnded(userId);
}

/**
 * The device a device session is bound to, or null when the session must
 * not be used, in which case it has been ended. `headers` must carry the
 * device's own cookie.
 */
export async function resolveSharedDeviceSession(input: {
  sessionId: string;
  userId: string;
  headers: Headers;
  now?: number;
}): Promise<SharedDeviceRef | null> {
  const now = input.now ?? Date.now();
  const [row] = await db
    .select({
      userId: sharedDeviceSessionTable.userId,
      workspaceId: sharedDeviceSessionTable.workspaceId,
      lastSeenAt: sharedDeviceSessionTable.lastSeenAt,
      expiresAt: sharedDeviceSessionTable.expiresAt,
      deviceId: sharedDeviceTable.id,
      deviceName: sharedDeviceTable.name,
      deviceWorkspaceId: sharedDeviceTable.workspaceId,
      projectIds: sharedDeviceTable.projectIds,
      secretHash: sharedDeviceTable.secretHash,
      lastUsedAt: sharedDeviceTable.lastUsedAt,
      enabled: sharedDeviceSettingsTable.enabled,
      idleMinutes: sharedDeviceSettingsTable.idleMinutes,
      operatorDeactivatedAt: floorOperatorTable.deactivatedAt,
    })
    .from(sharedDeviceSessionTable)
    .innerJoin(
      sharedDeviceTable,
      eq(sharedDeviceTable.id, sharedDeviceSessionTable.deviceId),
    )
    .leftJoin(
      sharedDeviceSettingsTable,
      eq(sharedDeviceSettingsTable.workspaceId, sharedDeviceTable.workspaceId),
    )
    // A floor operator switched off while a device unlocked them: the
    // session that slipped past the deactivation ends on its next request.
    .leftJoin(
      floorOperatorTable,
      eq(floorOperatorTable.userId, sharedDeviceSessionTable.userId),
    )
    .where(eq(sharedDeviceSessionTable.sessionId, input.sessionId))
    .limit(1);

  const secret = readDeviceSecret(input.headers);
  const idleMs =
    (row?.idleMinutes ?? DEFAULT_IDLE_MINUTES) * 60_000 + IDLE_GRACE_MS;
  const usable = Boolean(
    row &&
      row.userId === input.userId &&
      row.workspaceId === row.deviceWorkspaceId &&
      row.enabled === true &&
      !row.operatorDeactivatedAt &&
      row.secretHash &&
      secret &&
      sameDigest(hashSecret(secret), row.secretHash) &&
      row.expiresAt.getTime() > now &&
      now - row.lastSeenAt.getTime() <= idleMs,
  );
  if (!row || !usable) {
    await endSession(input.sessionId, input.userId);
    return null;
  }

  if (now - row.lastSeenAt.getTime() >= TOUCH_EVERY_MS) {
    void db
      .update(sharedDeviceSessionTable)
      .set({ lastSeenAt: new Date(now) })
      .where(eq(sharedDeviceSessionTable.sessionId, input.sessionId))
      .catch(() => {});
  }
  if (!row.lastUsedAt || now - row.lastUsedAt.getTime() >= 60_000) {
    void db
      .update(sharedDeviceTable)
      .set({ lastUsedAt: new Date(now) })
      .where(eq(sharedDeviceTable.id, row.deviceId))
      .catch(() => {});
  }

  return {
    id: row.deviceId,
    name: row.deviceName,
    workspaceId: row.deviceWorkspaceId,
    projectIds: row.projectIds?.length ? row.projectIds : null,
  };
}

/**
 * Ends device sessions that are past their idle time or their shift, whose
 * workspace turned shared devices off, or whose device is gone. The request
 * path ends them too; this closes the sockets of a device left alone.
 */
export async function sweepIdleDeviceSessions(now = Date.now()) {
  const at = new Date(now);
  const stale = db
    .select({ id: sharedDeviceSessionTable.sessionId })
    .from(sharedDeviceSessionTable)
    .innerJoin(
      sharedDeviceTable,
      eq(sharedDeviceTable.id, sharedDeviceSessionTable.deviceId),
    )
    .leftJoin(
      sharedDeviceSettingsTable,
      eq(sharedDeviceSettingsTable.workspaceId, sharedDeviceTable.workspaceId),
    )
    .where(
      or(
        lt(sharedDeviceSessionTable.expiresAt, at),
        sql`${sharedDeviceSettingsTable.enabled} is not true`,
        sql`${sharedDeviceSessionTable.lastSeenAt} < ${at.toISOString()}::timestamptz - make_interval(mins => coalesce(${sharedDeviceSettingsTable.idleMinutes}, ${DEFAULT_IDLE_MINUTES})) - make_interval(secs => ${IDLE_GRACE_MS / 1000})`,
      ),
    );
  const ended = await db
    .delete(sessionTable)
    .where(
      or(
        inArray(sessionTable.id, stale),
        // A device session whose device was revoked or deleted.
        and(
          like(sessionTable.token, DEVICE_SESSION_TOKEN_LIKE),
          notExists(
            db
              .select({ id: sharedDeviceSessionTable.sessionId })
              .from(sharedDeviceSessionTable)
              .where(eq(sharedDeviceSessionTable.sessionId, sessionTable.id)),
          ),
        ),
      ),
    )
    .returning({ userId: sessionTable.userId });
  for (const userId of new Set(ended.map((row) => row.userId))) {
    publishSessionsEnded(userId);
  }
  return ended.length;
}

/** The shared device of the request in flight, if it is a device session. */
export function currentSharedDevice(): SharedDeviceRef | null {
  const c = auditContext.getStore()?.c;
  const apiKey = c?.get("apiKey") as
    | { sharedDevice?: SharedDeviceRef | null }
    | undefined;
  return apiKey?.sharedDevice ?? null;
}
