import { isGuestRole } from "@margaya/permissions";
import { and, eq, inArray } from "drizzle-orm";
import db from "../database";
import {
  projectMemberTable,
  projectTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import {
  isWorkspaceManagerRole,
  projectPeople,
  usersWhoCanSeeProject,
} from "../project/visibility";
import { canStillAct } from "../utils/can-still-act";
import { roleStatements } from "../utils/role-ceiling";

type Approver = { id: string; name: string };

/**
 * The people among `userIds` who may be named as approvers on a task of the
 * project: workspace members who can still act (utils/can-still-act.ts: never
 * AI agents, banned people or deactivated operators), can see the project and
 * may change its tasks (task:update). Their workspace role counts, capped by
 * their project role wherever one caps them (a guest's, or a member's in a
 * restricted project), the same way requests are checked
 * (utils/require-workspace-permission.ts). Someone who may only look at the
 * project would otherwise be enough to approve on another person's behalf.
 */
export async function eligibleApprovers(
  projectId: string,
  userIds: readonly string[],
  executor: Pick<typeof db, "select"> = db,
): Promise<Map<string, Approver>> {
  const ids = [...new Set(userIds)];
  const out = new Map<string, Approver>();
  if (ids.length === 0) return out;
  const [project] = await executor
    .select({
      workspaceId: projectTable.workspaceId,
      visibility: projectTable.visibility,
    })
    .from(projectTable)
    .where(eq(projectTable.id, projectId))
    .limit(1);
  if (!project) return out;

  const [rows, visible] = await Promise.all([
    executor
      .select({
        id: userTable.id,
        name: userTable.name,
        workspaceRole: workspaceUserTable.role,
        projectRole: projectMemberTable.role,
      })
      .from(workspaceUserTable)
      .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
      .leftJoin(
        projectMemberTable,
        and(
          eq(projectMemberTable.projectId, projectId),
          eq(projectMemberTable.userId, workspaceUserTable.userId),
        ),
      )
      .where(
        and(
          eq(workspaceUserTable.workspaceId, project.workspaceId),
          inArray(workspaceUserTable.userId, ids),
          // Asked and unable to answer, a request would wait for good.
          canStillAct,
        ),
      ),
    usersWhoCanSeeProject(projectId, ids, executor),
  ]);

  const grants = new Map<string, Promise<boolean>>();
  const roleUpdatesTasks = (role: string) => {
    let granted = grants.get(role);
    if (!granted) {
      granted = roleStatements(project.workspaceId, role, executor).then(
        (statements) => Boolean(statements?.task?.includes("update")),
      );
      grants.set(role, granted);
    }
    return granted;
  };
  const restricted = project.visibility === "restricted";

  for (const row of rows) {
    if (!visible.has(row.id) || !row.workspaceRole) continue;
    if (!(await roleUpdatesTasks(row.workspaceRole))) continue;
    const capped =
      row.projectRole &&
      !isWorkspaceManagerRole(row.workspaceRole) &&
      (restricted || isGuestRole(row.workspaceRole));
    if (capped && !(await roleUpdatesTasks(row.projectRole as string))) {
      continue;
    }
    out.set(row.id, { id: row.id, name: row.name });
  }
  return out;
}

/** Everyone who may be asked to approve the project's tasks, by name. */
export async function approverCandidates(
  projectId: string,
): Promise<{ id: string; name: string; image: string | null }[]> {
  const people = await projectPeople(projectId);
  const eligible = await eligibleApprovers(
    projectId,
    people.map((person) => person.id),
  );
  return people.filter((person) => eligible.has(person.id));
}
