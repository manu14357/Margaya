import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import {
  departmentTable,
  memberAbsenceTable,
  memberProfileTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { isPersonSql } from "./members";
import { PEOPLE_APP_KEY } from "./types";

// People as the rest of the API asks about them. Only people who are in the
// workspace now: a profile stays when someone leaves, and comes back with
// them.

/**
 * The people of these departments and their leads, for approvals and
 * notifications. A sub-department's people count only when it is named too.
 * Answers with the People app off as well, so a policy keeps its approvers.
 */
export async function departmentMemberIds(
  executor: Executor,
  workspaceId: string,
  departmentIds: readonly string[],
): Promise<string[]> {
  if (departmentIds.length === 0) return [];
  const ids = [...departmentIds];
  const rows = await executor
    .selectDistinct({ id: userTable.id, name: userTable.name })
    .from(workspaceUserTable)
    .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
    .leftJoin(
      memberProfileTable,
      and(
        eq(memberProfileTable.workspaceId, workspaceUserTable.workspaceId),
        eq(memberProfileTable.userId, workspaceUserTable.userId),
      ),
    )
    .innerJoin(
      departmentTable,
      and(
        eq(departmentTable.workspaceId, workspaceUserTable.workspaceId),
        inArray(departmentTable.id, ids),
        sql`(${departmentTable.id} = ${memberProfileTable.departmentId} or ${departmentTable.managerId} = ${workspaceUserTable.userId})`,
      ),
    )
    .where(and(eq(workspaceUserTable.workspaceId, workspaceId), isPersonSql))
    .orderBy(asc(userTable.name), asc(userTable.id));
  return rows.map((row) => row.id);
}

/** The people whose manager this person is, however many levels down. */
export async function managedUserIds(
  executor: Executor,
  workspaceId: string,
  managerId: string,
): Promise<string[]> {
  // "union" ends a loop of managers, should one ever be stored. Someone who
  // left still links their people to the managers above.
  const { rows } = await executor.execute<{ user_id: string }>(sql`
    with recursive managed(user_id) as (
      select ${memberProfileTable.userId} from ${memberProfileTable}
      where ${memberProfileTable.workspaceId} = ${workspaceId}
        and ${memberProfileTable.managerId} = ${managerId}
      union
      select ${memberProfileTable.userId} from ${memberProfileTable}
      inner join managed on ${memberProfileTable.managerId} = managed.user_id
      where ${memberProfileTable.workspaceId} = ${workspaceId}
    )
    select managed.user_id from managed
    where managed.user_id <> ${managerId} and exists (
      select 1 from ${workspaceUserTable}
      where ${workspaceUserTable.workspaceId} = ${workspaceId}
        and ${workspaceUserTable.userId} = managed.user_id
    )
  `);
  return rows.map((row) => row.user_id);
}

/** A person's own manager while that manager is in the workspace, or null. */
export async function managerOf(
  executor: Executor,
  workspaceId: string,
  userId: string,
): Promise<string | null> {
  const profiles = await workProfiles(executor, workspaceId, [userId]);
  return profiles.get(userId)?.managerId ?? null;
}

export type WorkProfile = {
  departmentId: string | null;
  /** Null as well when the manager has left the workspace. */
  managerId: string | null;
  siteId: string | null;
  shiftId: string | null;
  workCenterId: string | null;
  /** Hours a week when they differ from the workspace's. */
  weeklyHours: string | null;
};

/** Where and when people work; someone without a profile is not in it. */
export async function workProfiles(
  executor: Executor,
  workspaceId: string,
  userIds?: readonly string[],
): Promise<Map<string, WorkProfile>> {
  if (userIds?.length === 0) return new Map();
  const rows = await executor
    .select({
      userId: memberProfileTable.userId,
      departmentId: memberProfileTable.departmentId,
      managerId: sql<
        string | null
      >`(select "manager"."user_id" from ${workspaceUserTable} as "manager" where "manager"."workspace_id" = ${memberProfileTable.workspaceId} and "manager"."user_id" = ${memberProfileTable.managerId} limit 1)`,
      siteId: memberProfileTable.siteId,
      shiftId: memberProfileTable.shiftId,
      workCenterId: memberProfileTable.workCenterId,
      weeklyHours: memberProfileTable.weeklyHours,
    })
    .from(memberProfileTable)
    .innerJoin(
      workspaceUserTable,
      and(
        eq(workspaceUserTable.workspaceId, memberProfileTable.workspaceId),
        eq(workspaceUserTable.userId, memberProfileTable.userId),
      ),
    )
    .where(
      and(
        eq(memberProfileTable.workspaceId, workspaceId),
        userIds ? inArray(memberProfileTable.userId, [...userIds]) : undefined,
      ),
    );
  return new Map(rows.map(({ userId, ...row }) => [userId, row]));
}

/**
 * Who is away on which days (YYYY-MM-DD, both ends included). Never why.
 * `hours` is set when they are away for a part of each day. Nothing while
 * the People app is off.
 */
export async function absencesBetween(
  executor: Executor,
  input: {
    workspaceId: string;
    from: string;
    to: string;
    userIds?: readonly string[];
  },
): Promise<
  { userId: string; from: string; to: string; hours: number | null }[]
> {
  const { workspaceId, from, to, userIds } = input;
  if (
    userIds?.length === 0 ||
    !(await isWorkspaceAppEnabled(workspaceId, PEOPLE_APP_KEY))
  ) {
    return [];
  }
  const rows = await executor
    .select({
      userId: memberAbsenceTable.userId,
      from: memberAbsenceTable.startsOn,
      to: memberAbsenceTable.endsOn,
      hours: memberAbsenceTable.hours,
    })
    .from(memberAbsenceTable)
    .innerJoin(
      workspaceUserTable,
      and(
        eq(workspaceUserTable.workspaceId, memberAbsenceTable.workspaceId),
        eq(workspaceUserTable.userId, memberAbsenceTable.userId),
      ),
    )
    .where(
      and(
        eq(memberAbsenceTable.workspaceId, workspaceId),
        lte(memberAbsenceTable.startsOn, to),
        gte(memberAbsenceTable.endsOn, from),
        userIds ? inArray(memberAbsenceTable.userId, [...userIds]) : undefined,
      ),
    )
    .orderBy(asc(memberAbsenceTable.startsOn), asc(memberAbsenceTable.id));
  return rows.map((row) => ({
    ...row,
    hours: row.hours === null ? null : Number(row.hours),
  }));
}
