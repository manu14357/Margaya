import { and, eq, sql } from "drizzle-orm";
import type db from "../database";
import {
  type approvalPolicyTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import { departmentMemberIds } from "../people/service";
import { splitRoles } from "../utils/role-ceiling";
import { groupMemberIds } from "../workspace-group/service";

export type Executor =
  | typeof db
  | Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Named people first (in the policy's order), then everyone else by name. */
export function orderApprovers(
  userIds: readonly string[],
  roleHolders: readonly { id: string; name: string }[],
): string[] {
  const out: string[] = [];
  for (const id of userIds) if (!out.includes(id)) out.push(id);
  const sorted = [...roleHolders].sort(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
  for (const holder of sorted) {
    if (!out.includes(holder.id)) out.push(holder.id);
  }
  return out;
}

/**
 * The members a policy names, in order: its named people who are still
 * members, then everyone holding one of its roles, the people and the lead
 * of its departments, and the people in its groups. Never AI agents.
 */
export async function policyApproverIds(
  executor: Executor,
  workspaceId: string,
  policy: Pick<
    typeof approvalPolicyTable.$inferSelect,
    | "approverUserIds"
    | "approverRoles"
    | "approverDepartmentIds"
    | "approverGroupIds"
  >,
): Promise<string[]> {
  const members = await executor
    .select({
      id: workspaceUserTable.userId,
      name: userTable.name,
      role: workspaceUserTable.role,
    })
    .from(workspaceUserTable)
    .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        sql`${userTable.kind} <> 'agent'`,
      ),
    );
  const memberIds = new Set(members.map((member) => member.id));
  const roles = new Set(policy.approverRoles);
  const inDepartment = new Set(
    await departmentMemberIds(
      executor,
      workspaceId,
      policy.approverDepartmentIds,
    ),
  );
  const inGroup = new Set(
    await groupMemberIds(executor, workspaceId, policy.approverGroupIds),
  );
  const others = members.filter(
    (member) =>
      inDepartment.has(member.id) ||
      inGroup.has(member.id) ||
      splitRoles(member.role).some((role) => roles.has(role)),
  );
  return orderApprovers(
    policy.approverUserIds.filter((id) => memberIds.has(id)),
    others,
  );
}
