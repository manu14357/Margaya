import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { workspaceUserTable } from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { managedUserIds, managerOf } from "../people/service";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";

// Whose hours somebody sees, changes and signs off; the same rule for
// attendance and for the time weeks. People come in three rings: yourself,
// the people you manage (however many levels down), and everyone for holders
// of the workspace permission.

type ScopedKey =
  | {
      permissions?: Record<string, string[]> | null;
      sharedDevice?: unknown;
    }
  | undefined;

const inScope = (c: Context, resource: string, action: string) => {
  const key = c.get("apiKey") as ScopedKey;
  return (
    !key?.permissions || key.permissions[resource]?.includes(action) === true
  );
};

/**
 * A key or app with a limited scope needs the action in that scope too, also
 * where the person's right comes from being someone's manager or themselves.
 * A shared device has none of these routes but the clock, which is its own.
 */
export function assertKeyScope(c: Context, resource: string, action: string) {
  if ((c.get("apiKey") as ScopedKey)?.sharedDevice) return;
  if (!inScope(c, resource, action)) {
    throw new HTTPException(403, {
      message: `This key needs ${resource}:${action}`,
    });
  }
}

/**
 * Nobody signs off their own hours, unless they own the workspace and have
 * no manager: then there is nobody above them to ask.
 */
export async function signsOwnHours(
  executor: Executor,
  workspaceId: string,
  userId: string,
): Promise<boolean> {
  const [member] = await executor
    .select({ role: workspaceUserTable.role })
    .from(workspaceUserTable)
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        eq(workspaceUserTable.userId, userId),
      ),
    )
    .limit(1);
  const roles = (member?.role ?? "").split(",").map((role) => role.trim());
  return (
    roles.includes("owner") && !(await managerOf(executor, workspaceId, userId))
  );
}

export type HoursReach = {
  workspaceId: string;
  userId: string;
  /** Sees everyone's hours. */
  seesAll: boolean;
  /** Signs off everyone's hours. */
  decidesAll: boolean;
  team: ReadonlySet<string>;
  ownToo: boolean;
};

async function reach(
  c: Context,
  seesAll: boolean,
  decidesAll: boolean,
  teamToo: boolean,
): Promise<HoursReach> {
  const workspaceId = c.get("workspaceId") as string;
  const userId = c.get("userId") as string;
  return {
    workspaceId,
    userId,
    seesAll: seesAll || decidesAll,
    decidesAll,
    team: new Set(teamToo ? await managedUserIds(db, workspaceId, userId) : []),
    ownToo: await signsOwnHours(db, workspaceId, userId),
  };
}

/** Attendance: attendance:read sees everyone's, attendance:update changes it. */
export async function attendanceReach(c: Context) {
  const [sees, changes] = await Promise.all([
    hasWorkspacePermission(c, { attendance: ["read"] }),
    hasWorkspacePermission(c, { attendance: ["update"] }),
  ]);
  return reach(c, sees, changes, inScope(c, "attendance", "read"));
}

/** Time weeks: time_week:approve sees and signs off everyone's. */
export async function weekReach(c: Context) {
  const approves = await hasWorkspacePermission(c, { time_week: ["approve"] });
  return reach(c, approves, approves, inScope(c, "attendance", "read"));
}

export const seesHoursOf = (who: HoursReach, personId: string) =>
  who.seesAll || personId === who.userId || who.team.has(personId);

export const decidesHoursOf = (who: HoursReach, personId: string) =>
  personId === who.userId
    ? who.ownToo
    : who.decidesAll || who.team.has(personId);

/** Whom a list may name; null for everyone. */
export const visiblePeople = (who: HoursReach): string[] | null =>
  who.seesAll ? null : [who.userId, ...who.team];
