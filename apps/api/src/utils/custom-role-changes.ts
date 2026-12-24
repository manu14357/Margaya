import { DEFAULT_ROLE_NAMES } from "@margaya/permissions";
import { and, eq, gt, sql } from "drizzle-orm";
import db from "../database";
import {
  approvalPolicyTable,
  invitationTable,
  projectMemberTable,
  projectTable,
  workspaceRoleTable,
  workspaceUserTable,
} from "../database/schema";
import { roleNameProblem } from "./check-role-name";
import { splitRoles } from "./role-ceiling";

type RoleChange = {
  path: string;
  body?: Record<string, unknown>;
  workspaceId: string;
  userId: string | undefined;
};

async function namedRole({ body, workspaceId }: RoleChange) {
  if (typeof body?.roleName === "string") return body.roleName;
  if (typeof body?.roleId !== "string") return null;
  const [row] = await db
    .select({ role: workspaceRoleTable.role })
    .from(workspaceRoleTable)
    .where(
      and(
        eq(workspaceRoleTable.id, body.roleId),
        eq(workspaceRoleTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  return row?.role ?? null;
}

async function deletionProblem(change: RoleChange): Promise<string | null> {
  const role = await namedRole(change);
  if (!role) return null;
  if ((DEFAULT_ROLE_NAMES as readonly string[]).includes(role)) {
    return "This role comes with every workspace and can't be deleted.";
  }
  // Someone outside gets the endpoint's own refusal, not who was invited.
  const [member] = await db
    .select({ id: workspaceUserTable.id })
    .from(workspaceUserTable)
    .where(
      and(
        eq(workspaceUserTable.workspaceId, change.workspaceId),
        eq(workspaceUserTable.userId, change.userId ?? ""),
      ),
    )
    .limit(1);
  if (!member) return null;
  const open = await db
    .select({ role: invitationTable.role })
    .from(invitationTable)
    .where(
      and(
        eq(invitationTable.workspaceId, change.workspaceId),
        eq(invitationTable.status, "pending"),
        gt(invitationTable.expiresAt, new Date()),
      ),
    );
  if (open.some((invitation) => splitRoles(invitation.role).includes(role))) {
    return "An open invitation uses this role. Cancel the invitation, or let the person join and give them another role, before you delete it.";
  }
  const [inProject] = await db
    .select({ id: projectMemberTable.projectId })
    .from(projectMemberTable)
    .innerJoin(projectTable, eq(projectTable.id, projectMemberTable.projectId))
    .where(
      and(
        eq(projectTable.workspaceId, change.workspaceId),
        eq(projectMemberTable.role, role),
      ),
    )
    .limit(1);
  if (inProject) {
    return "Someone has this role in a project. Give them another role there before you delete it.";
  }
  const [policy] = await db
    .select({ name: approvalPolicyTable.name })
    .from(approvalPolicyTable)
    .where(
      and(
        eq(approvalPolicyTable.workspaceId, change.workspaceId),
        eq(approvalPolicyTable.active, true),
        sql`${approvalPolicyTable.approverRoles} @> ${JSON.stringify([role])}::jsonb`,
      ),
    )
    .limit(1);
  return policy
    ? `The approval policy "${policy.name}" asks people with this role. Choose other approvers before you delete it.`
    : null;
}

/**
 * Why a role can't be made, changed or deleted this way, or null when it can.
 * Members and invitations hold a role by its name, and Better Auth changes
 * neither: a renamed or deleted role would leave them with no rights, until
 * someone makes a new role of that name with other ones.
 */
export async function customRoleProblem(
  change: RoleChange,
): Promise<string | null> {
  const { path, body } = change;
  if (path === "/organization/create-role") {
    return typeof body?.role === "string" ? roleNameProblem(body.role) : null;
  }
  if (path === "/organization/delete-role") return deletionProblem(change);
  const renamed = (body?.data as { roleName?: unknown } | undefined)?.roleName;
  if (typeof renamed !== "string") return null;
  return renamed.toLowerCase() === (await namedRole(change))
    ? null
    : "A role's name can't be changed. Create a new role and give it to the people who need it.";
}
