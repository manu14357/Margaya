import { DEFAULT_ROLE_NAMES, GUEST_ROLE } from "@margaya/permissions";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  approvalPolicyTable,
  departmentTable,
  userTable,
  workspaceRoleTable,
  workspaceUserTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { enabledWorkspaceApps } from "../workspace-app/gate";
import { groupsIn } from "../workspace-group/service";
import { approvalRecordTypes, getApprovalRecordType } from "./service";

// Authoring approval policies (workspace:manage_settings). Changes publish
// approval_policy.* events, which the audit log records.

type PolicyRow = typeof approvalPolicyTable.$inferSelect;

export const POLICY_NOT_FOUND = "Approval policy not found";
export const UNKNOWN_RECORD_TYPE = "This record type has no approvals";
export const NO_APPROVERS =
  "Name at least one approver, role, department or group";
export const UNKNOWN_GROUP = "Group not found in this workspace";
export const UNKNOWN_DEPARTMENT = "Department not found in this workspace";
export const NOT_MEMBERS =
  "Each approver must be a person in this workspace (AI agents never approve)";
export const UNKNOWN_ROLE = "Role not found in this workspace";
export const NO_TOTAL =
  "Records of this type have no total, so the policy can't have an amount";
export const COUNT_TOO_HIGH =
  "The policy needs more approvals than it names approvers";
export const CURRENCY_WITHOUT_AMOUNT = "A currency needs an amount";

const BUILT_IN_APPROVER_ROLES = new Set<string>([
  ...DEFAULT_ROLE_NAMES,
  "owner",
]);

async function assertMembers(workspaceId: string, userIds: string[]) {
  if (userIds.length === 0) return;
  const rows = await db
    .select({ id: workspaceUserTable.userId })
    .from(workspaceUserTable)
    .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        inArray(workspaceUserTable.userId, userIds),
        sql`${userTable.kind} <> 'agent'`,
      ),
    );
  const found = new Set(rows.map((row) => row.id));
  if (userIds.some((id) => !found.has(id))) {
    throw new HTTPException(400, { message: NOT_MEMBERS });
  }
}

async function assertRoles(workspaceId: string, roles: string[]) {
  const custom = roles.filter((role) => !BUILT_IN_APPROVER_ROLES.has(role));
  if (custom.includes(GUEST_ROLE)) {
    throw new HTTPException(400, { message: UNKNOWN_ROLE });
  }
  if (custom.length === 0) return;
  const rows = await db
    .select({ role: workspaceRoleTable.role })
    .from(workspaceRoleTable)
    .where(
      and(
        eq(workspaceRoleTable.workspaceId, workspaceId),
        inArray(workspaceRoleTable.role, custom),
      ),
    );
  const found = new Set(rows.map((row) => row.role));
  if (custom.some((role) => !found.has(role))) {
    throw new HTTPException(400, { message: UNKNOWN_ROLE });
  }
}

async function assertDepartments(workspaceId: string, ids: string[]) {
  if (ids.length === 0) return;
  const rows = await db
    .select({ id: departmentTable.id })
    .from(departmentTable)
    .where(
      and(
        eq(departmentTable.workspaceId, workspaceId),
        inArray(departmentTable.id, ids),
      ),
    );
  if (rows.length !== ids.length) {
    throw new HTTPException(400, { message: UNKNOWN_DEPARTMENT });
  }
}

async function assertGroups(workspaceId: string, ids: string[]) {
  if (ids.length === 0) return;
  const found = await groupsIn(db, workspaceId, ids);
  if (found.length !== new Set(ids).size) {
    throw new HTTPException(400, { message: UNKNOWN_GROUP });
  }
}

type PolicyFields = {
  recordType: string;
  minAmount: string | null;
  currency: string | null;
  approverUserIds: string[];
  approverRoles: string[];
  approverDepartmentIds: string[];
  approverGroupIds: string[];
  requiredCount: number | null;
};

/**
 * The rules every saved policy keeps, whatever changed. Membership and roles
 * are checked for the lists being saved (`verify`), so a person who left or
 * a deleted role never blocks renaming or turning a policy off.
 */
export async function assertPolicy(
  workspaceId: string,
  policy: PolicyFields,
  verify: {
    users: string[];
    roles: string[];
    departments: string[];
    groups: string[];
  } = {
    users: policy.approverUserIds,
    roles: policy.approverRoles,
    departments: policy.approverDepartmentIds,
    groups: policy.approverGroupIds,
  },
) {
  const type = getApprovalRecordType(policy.recordType);
  if (!type) throw new HTTPException(400, { message: UNKNOWN_RECORD_TYPE });
  if (policy.minAmount !== null && !type.hasAmount) {
    throw new HTTPException(400, { message: NO_TOTAL });
  }
  if (policy.currency !== null && policy.minAmount === null) {
    throw new HTTPException(400, { message: CURRENCY_WITHOUT_AMOUNT });
  }
  const groups =
    policy.approverRoles.length +
    policy.approverDepartmentIds.length +
    policy.approverGroupIds.length;
  if (policy.approverUserIds.length + groups === 0) {
    throw new HTTPException(400, { message: NO_APPROVERS });
  }
  if (
    policy.requiredCount !== null &&
    groups === 0 &&
    policy.requiredCount > policy.approverUserIds.length
  ) {
    throw new HTTPException(400, { message: COUNT_TOO_HIGH });
  }
  await Promise.all([
    assertMembers(workspaceId, verify.users),
    assertRoles(workspaceId, verify.roles),
    assertDepartments(workspaceId, verify.departments),
    assertGroups(workspaceId, verify.groups),
  ]);
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

async function shapePolicies(workspaceId: string, rows: PolicyRow[]) {
  const ids = unique(rows.flatMap((row) => row.approverUserIds));
  const members = ids.length
    ? await db
        .select({
          id: userTable.id,
          name: userTable.name,
          image: userTable.image,
        })
        .from(workspaceUserTable)
        .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
        .where(
          and(
            eq(workspaceUserTable.workspaceId, workspaceId),
            inArray(workspaceUserTable.userId, ids),
          ),
        )
    : [];
  const byId = new Map(members.map((member) => [member.id, member]));
  const departmentIds = unique(
    rows.flatMap((row) => row.approverDepartmentIds),
  );
  const departments = departmentIds.length
    ? await db
        .select({ id: departmentTable.id, name: departmentTable.name })
        .from(departmentTable)
        .where(
          and(
            eq(departmentTable.workspaceId, workspaceId),
            inArray(departmentTable.id, departmentIds),
          ),
        )
    : [];
  const groups = await groupsIn(
    db,
    workspaceId,
    unique(rows.flatMap((row) => row.approverGroupIds)),
  );
  return rows.map((row) => {
    const approverUsers = row.approverUserIds.flatMap((id) => {
      const member = byId.get(id);
      return member ? [member] : [];
    });
    return {
      id: row.id,
      recordType: row.recordType,
      name: row.name,
      minAmount: row.minAmount,
      currency: row.currency,
      approverUsers,
      removedApproverCount: row.approverUserIds.length - approverUsers.length,
      approverRoles: row.approverRoles,
      approverDepartments: departments.filter(({ id }) =>
        row.approverDepartmentIds.includes(id),
      ),
      // A group deleted since drops out (deleting one in use is refused).
      approverGroups: groups.filter(({ id }) =>
        row.approverGroupIds.includes(id),
      ),
      requiredCount: row.requiredCount,
      ordered: row.ordered,
      active: row.active,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  });
}

export async function listPolicies(workspaceId: string) {
  const [rows, enabled] = await Promise.all([
    db
      .select()
      .from(approvalPolicyTable)
      .where(eq(approvalPolicyTable.workspaceId, workspaceId))
      .orderBy(
        asc(approvalPolicyTable.recordType),
        sql`${approvalPolicyTable.minAmount} asc nulls first`,
        asc(approvalPolicyTable.createdAt),
      ),
    enabledWorkspaceApps(workspaceId),
  ]);
  const on = new Set<string>(enabled);
  return {
    policies: await shapePolicies(workspaceId, rows),
    recordTypes: approvalRecordTypes().map((type) => ({
      type: type.type,
      appKey: type.appKey,
      hasAmount: type.hasAmount,
      appEnabled: on.has(type.appKey),
    })),
  };
}

async function loadPolicy(workspaceId: string, policyId: string) {
  const [row] = await db
    .select()
    .from(approvalPolicyTable)
    .where(
      and(
        eq(approvalPolicyTable.id, policyId),
        eq(approvalPolicyTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: POLICY_NOT_FOUND });
  return row;
}

async function shapeOne(workspaceId: string, row: PolicyRow) {
  const [policy] = await shapePolicies(workspaceId, [row]);
  return policy as NonNullable<typeof policy>;
}

export async function createPolicy(input: {
  workspaceId: string;
  userId: string;
  recordType: string;
  name: string;
  minAmount: string | null;
  currency: string | null;
  approverUserIds: string[];
  approverRoles: string[];
  approverDepartmentIds: string[];
  approverGroupIds: string[];
  requiredCount: number | null;
  ordered: boolean;
  active: boolean;
}) {
  const values = {
    ...input,
    approverUserIds: unique(input.approverUserIds),
    approverRoles: unique(input.approverRoles),
    approverDepartmentIds: unique(input.approverDepartmentIds),
    approverGroupIds: unique(input.approverGroupIds),
  };
  await assertPolicy(input.workspaceId, values);
  const [row] = await db
    .insert(approvalPolicyTable)
    .values({
      workspaceId: input.workspaceId,
      recordType: values.recordType,
      name: values.name,
      minAmount: values.minAmount,
      currency: values.currency,
      approverUserIds: values.approverUserIds,
      approverRoles: values.approverRoles,
      approverDepartmentIds: values.approverDepartmentIds,
      approverGroupIds: values.approverGroupIds,
      requiredCount: values.requiredCount,
      ordered: values.ordered,
      active: values.active,
      createdBy: input.userId,
      updatedBy: input.userId,
    })
    .returning();
  if (!row) throw new Error("Failed to create the approval policy");
  await publishEvent("approval_policy.created", {
    workspaceId: input.workspaceId,
    userId: input.userId,
    policyId: row.id,
    name: row.name,
    recordType: row.recordType,
  });
  return shapeOne(input.workspaceId, row);
}

export async function updatePolicy(input: {
  workspaceId: string;
  userId: string;
  policyId: string;
  patch: Partial<{
    name: string;
    minAmount: string | null;
    currency: string | null;
    approverUserIds: string[];
    approverRoles: string[];
    approverDepartmentIds: string[];
    approverGroupIds: string[];
    requiredCount: number | null;
    ordered: boolean;
    active: boolean;
  }>;
}) {
  const current = await loadPolicy(input.workspaceId, input.policyId);
  const patch = {
    ...input.patch,
    ...(input.patch.approverUserIds
      ? { approverUserIds: unique(input.patch.approverUserIds) }
      : {}),
    ...(input.patch.approverRoles
      ? { approverRoles: unique(input.patch.approverRoles) }
      : {}),
    ...(input.patch.approverDepartmentIds
      ? { approverDepartmentIds: unique(input.patch.approverDepartmentIds) }
      : {}),
    ...(input.patch.approverGroupIds
      ? { approverGroupIds: unique(input.patch.approverGroupIds) }
      : {}),
  };
  const next = { ...current, ...patch };
  await assertPolicy(input.workspaceId, next, {
    users: patch.approverUserIds ?? [],
    roles: patch.approverRoles ?? [],
    departments: patch.approverDepartmentIds ?? [],
    groups: patch.approverGroupIds ?? [],
  });
  const changed = Object.keys(patch).filter(
    (key) =>
      JSON.stringify(current[key as keyof PolicyRow]) !==
      JSON.stringify(patch[key as keyof typeof patch]),
  );
  if (changed.length === 0) return shapeOne(input.workspaceId, current);
  const [row] = await db
    .update(approvalPolicyTable)
    .set({ ...patch, updatedBy: input.userId })
    .where(
      and(
        eq(approvalPolicyTable.id, current.id),
        eq(approvalPolicyTable.workspaceId, input.workspaceId),
      ),
    )
    .returning();
  if (!row) throw new HTTPException(404, { message: POLICY_NOT_FOUND });
  await publishEvent("approval_policy.updated", {
    workspaceId: input.workspaceId,
    userId: input.userId,
    policyId: row.id,
    name: row.name,
    recordType: row.recordType,
    changed,
  });
  return shapeOne(input.workspaceId, row);
}

export async function deletePolicy(input: {
  workspaceId: string;
  userId: string;
  policyId: string;
}) {
  const current = await loadPolicy(input.workspaceId, input.policyId);
  await db
    .delete(approvalPolicyTable)
    .where(
      and(
        eq(approvalPolicyTable.id, current.id),
        eq(approvalPolicyTable.workspaceId, input.workspaceId),
      ),
    );
  await publishEvent("approval_policy.deleted", {
    workspaceId: input.workspaceId,
    userId: input.userId,
    policyId: current.id,
    name: current.name,
    recordType: current.recordType,
  });
  return { id: current.id, deleted: true as const };
}
