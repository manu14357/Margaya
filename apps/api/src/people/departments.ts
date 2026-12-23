import { and, asc, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  approvalPolicyTable,
  departmentTable,
  memberProfileTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { isUniqueViolation, requiredLine } from "../supplier/clean";
import type { Transaction } from "../utils/posting";
import { assertPerson } from "./members";
import { publishPeopleChange } from "./platform";
import { MAX_DEPARTMENTS, MAX_NAME, PEOPLE_RECORD_EVENTS } from "./types";

// Departments: a small tree with a lead each. A department still in use is
// never deleted, so nobody loses theirs without being moved first.

export const DEPARTMENT_NOT_FOUND = "Department not found in this workspace";
const NAME_TAKEN = "Another department already has this name";

type Caller = { workspaceId: string; userId: string };
export type DepartmentInput = {
  name: string;
  parentId?: string | null;
  managerId?: string | null;
};

export async function listDepartments(workspaceId: string) {
  const rows = await db
    .select({
      id: departmentTable.id,
      name: departmentTable.name,
      parentId: departmentTable.parentId,
      leadId: workspaceUserTable.userId,
      leadName: userTable.name,
      leadImage: userTable.image,
      people: sql<number>`(
        select count(*)::int from ${memberProfileTable}
        inner join ${workspaceUserTable} as "in_it"
          on "in_it"."workspace_id" = ${memberProfileTable.workspaceId}
          and "in_it"."user_id" = ${memberProfileTable.userId}
        where ${memberProfileTable.departmentId} = ${departmentTable.id}
      )`,
    })
    .from(departmentTable)
    // Somebody who left the workspace leads nothing.
    .leftJoin(
      workspaceUserTable,
      and(
        eq(workspaceUserTable.workspaceId, departmentTable.workspaceId),
        eq(workspaceUserTable.userId, departmentTable.managerId),
      ),
    )
    .leftJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
    .where(eq(departmentTable.workspaceId, workspaceId))
    .orderBy(asc(sql`lower(${departmentTable.name})`), asc(departmentTable.id));
  return rows.map(({ leadId, leadName, leadImage, ...row }) => ({
    ...row,
    lead: leadId
      ? { id: leadId, name: leadName ?? "", image: leadImage }
      : null,
  }));
}

/** 404 unless the department is the workspace's. */
export async function assertDepartment(
  executor: Executor,
  workspaceId: string,
  departmentId: string,
) {
  const [row] = await executor
    .select()
    .from(departmentTable)
    .where(
      and(
        eq(departmentTable.id, departmentId),
        eq(departmentTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: DEPARTMENT_NOT_FOUND });
  return row;
}

/** The department and everything below it. */
export async function departmentTreeIds(
  executor: Executor,
  workspaceId: string,
  departmentId: string,
): Promise<string[]> {
  const { rows } = await executor.execute<{ id: string }>(sql`
    with recursive tree(id) as (
      select ${departmentTable.id} from ${departmentTable}
      where ${departmentTable.id} = ${departmentId}
        and ${departmentTable.workspaceId} = ${workspaceId}
      union
      select ${departmentTable.id} from ${departmentTable}
      inner join tree on ${departmentTable.parentId} = tree.id
    )
    select id from tree
  `);
  return rows.map((row) => row.id);
}

/** Two people never build a loop together: the tree changes one at a time. */
export const lockTree = (tx: Transaction, workspaceId: string) =>
  tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`people_tree:${workspaceId}`}))`,
  );

async function checked(
  tx: Transaction,
  workspaceId: string,
  input: Partial<DepartmentInput>,
  departmentId: string | null,
) {
  const values: Partial<typeof departmentTable.$inferInsert> = {};
  if (input.name !== undefined) {
    values.name = requiredLine(input.name, "name", MAX_NAME);
  }
  if (input.managerId !== undefined) {
    if (input.managerId) await assertPerson(tx, workspaceId, input.managerId);
    values.managerId = input.managerId;
  }
  if (input.parentId !== undefined) {
    if (input.parentId) {
      await assertDepartment(tx, workspaceId, input.parentId);
      const below = departmentId
        ? await departmentTreeIds(tx, workspaceId, departmentId)
        : [];
      if (below.includes(input.parentId)) {
        throw new HTTPException(422, {
          message: "A department can't be inside itself",
        });
      }
    }
    values.parentId = input.parentId;
  }
  return values;
}

function rethrow(error: unknown): never {
  if (isUniqueViolation(error, "department_workspace_name_unique")) {
    throw new HTTPException(409, { message: NAME_TAKEN });
  }
  throw error;
}

async function announce(
  caller: Caller,
  change: "created" | "updated" | "deleted",
  department: { id: string; name: string },
) {
  await publishPeopleChange({
    workspaceId: caller.workspaceId,
    recordType: "people",
    recordId: department.id,
  });
  await publishEvent(PEOPLE_RECORD_EVENTS.departmentChanged, {
    ...caller,
    departmentId: department.id,
    name: department.name,
    change,
  });
}

export async function createDepartment(caller: Caller, input: DepartmentInput) {
  const { workspaceId } = caller;
  const row = await db
    .transaction(async (tx) => {
      await lockTree(tx, workspaceId);
      const [{ count } = { count: 0 }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(departmentTable)
        .where(eq(departmentTable.workspaceId, workspaceId));
      if (count >= MAX_DEPARTMENTS) {
        throw new HTTPException(422, {
          message: `A workspace has at most ${MAX_DEPARTMENTS} departments`,
        });
      }
      const values = await checked(tx, workspaceId, input, null);
      const [created] = await tx
        .insert(departmentTable)
        .values({ ...values, name: values.name ?? "", workspaceId })
        .returning();
      if (!created) throw new Error("The department was not saved");
      return created;
    })
    .catch(rethrow);
  await announce(caller, "created", row);
  return row.id;
}

export async function updateDepartment(
  caller: Caller,
  departmentId: string,
  input: Partial<DepartmentInput>,
) {
  const { workspaceId } = caller;
  const row = await db
    .transaction(async (tx) => {
      await lockTree(tx, workspaceId);
      const current = await assertDepartment(tx, workspaceId, departmentId);
      const values = await checked(tx, workspaceId, input, departmentId);
      if (Object.keys(values).length === 0) return current;
      const [updated] = await tx
        .update(departmentTable)
        .set(values)
        .where(eq(departmentTable.id, departmentId))
        .returning();
      return updated ?? current;
    })
    .catch(rethrow);
  await announce(caller, "updated", row);
}

export async function deleteDepartment(caller: Caller, departmentId: string) {
  const { workspaceId } = caller;
  const row = await db.transaction(async (tx) => {
    await lockTree(tx, workspaceId);
    const current = await assertDepartment(tx, workspaceId, departmentId);
    const {
      rows: [used],
    } = await tx.execute<{ people: number; below: number; policies: number }>(
      sql`select
        (select count(*)::int from ${memberProfileTable}
          inner join ${workspaceUserTable}
            on ${workspaceUserTable.workspaceId} = ${memberProfileTable.workspaceId}
            and ${workspaceUserTable.userId} = ${memberProfileTable.userId}
          where ${memberProfileTable.departmentId} = ${departmentId}) as people,
        (select count(*)::int from ${departmentTable}
          where ${departmentTable.parentId} = ${departmentId}) as below,
        (select count(*)::int from ${approvalPolicyTable}
          where ${approvalPolicyTable.workspaceId} = ${workspaceId}
            and ${approvalPolicyTable.approverDepartmentIds} @> ${JSON.stringify([departmentId])}::jsonb) as policies`,
    );
    if (used?.people) {
      throw new HTTPException(409, {
        message: "People are still in this department. Move them first.",
      });
    }
    if (used?.below) {
      throw new HTTPException(409, {
        message: "Other departments are inside this one. Move them first.",
      });
    }
    if (used?.policies) {
      throw new HTTPException(409, {
        message:
          "An approval policy names this department. Change the policy first.",
      });
    }
    await tx
      .delete(departmentTable)
      .where(eq(departmentTable.id, departmentId));
    return current;
  });
  await announce(caller, "deleted", row);
}

/** Departments by lower-case name, for the import. */
export async function departmentNames(
  executor: Executor,
  workspaceId: string,
): Promise<Map<string, { id: string; name: string }>> {
  const rows = await executor
    .select({ id: departmentTable.id, name: departmentTable.name })
    .from(departmentTable)
    .where(eq(departmentTable.workspaceId, workspaceId));
  return new Map(rows.map((row) => [row.name.toLowerCase(), row]));
}
