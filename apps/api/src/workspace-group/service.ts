import { createId } from "@paralleldrive/cuid2";
import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { recordAudit } from "../audit-log/record";
import db from "../database";
import {
  approvalPolicyTable,
  teamMemberTable,
  teamTable,
  workspaceUserTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { MAX_GROUP_MEMBERS, MAX_GROUPS } from "./schema";

// Workspace groups: named lists of members ("Quality leads", "Night shift")
// that people pick in one go where work is assigned. They live in the team
// tables Better Auth already created; the organization plugin's own team
// endpoints stay off, so these routes are the one way to change them.
//
// A group shows only people who are still workspace members: someone who
// leaves drops out of every list at once, and their row goes on the next
// change of that group.

// pg_advisory_xact_lock class for group names in one workspace.
const GROUP_NAME_LOCK = 1561;

export const GROUP_NAME_TAKEN = "A group with this name already exists";
export const GROUP_LIMIT = `A workspace can have at most ${MAX_GROUPS} groups`;
export const GROUP_NOT_FOUND = "Group not found";
export const NOT_MEMBERS = "Only workspace members can be in a group";
export const GROUP_APPROVES =
  "This group approves under an approval policy. Take it out of the policy first.";

export type WorkspaceGroup = {
  id: string;
  name: string;
  memberIds: string[];
  createdAt: Date;
};

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function lockNames(tx: Tx, workspaceId: string) {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(${GROUP_NAME_LOCK}, hashtext(${workspaceId}))`,
  );
}

async function nameTaken(
  tx: Tx,
  workspaceId: string,
  name: string,
  exceptId?: string,
) {
  const rows = await tx
    .select({ id: teamTable.id })
    .from(teamTable)
    .where(
      and(
        eq(teamTable.workspaceId, workspaceId),
        sql`lower(${teamTable.name}) = lower(${name})`,
      ),
    );
  return rows.some((row) => row.id !== exceptId);
}

/** The ids that are workspace members, unique, in the order given. */
async function membersOnly(
  executor: Tx | typeof db,
  workspaceId: string,
  userIds: readonly string[],
) {
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return [];
  if (unique.length > MAX_GROUP_MEMBERS) {
    throw new HTTPException(400, {
      message: `A group can hold at most ${MAX_GROUP_MEMBERS} people`,
    });
  }
  const rows = await executor
    .select({ userId: workspaceUserTable.userId })
    .from(workspaceUserTable)
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        inArray(workspaceUserTable.userId, unique),
      ),
    );
  const members = new Set(rows.map((row) => row.userId));
  if (unique.some((id) => !members.has(id))) {
    throw new HTTPException(400, { message: NOT_MEMBERS });
  }
  return unique;
}

type Executor = Tx | typeof db;

/** The groups among `ids` that belong to the workspace. */
export async function groupsIn(
  executor: Executor,
  workspaceId: string,
  ids: readonly string[],
): Promise<{ id: string; name: string }[]> {
  if (ids.length === 0) return [];
  return executor
    .select({ id: teamTable.id, name: teamTable.name })
    .from(teamTable)
    .where(
      and(
        eq(teamTable.workspaceId, workspaceId),
        inArray(teamTable.id, [...new Set(ids)]),
      ),
    )
    .orderBy(asc(sql`lower(${teamTable.name})`), asc(teamTable.id));
}

/**
 * The people in any of the groups who are still workspace members, each
 * once. Groups of other workspaces count for nothing.
 */
export async function groupMemberIds(
  executor: Executor,
  workspaceId: string,
  groupIds: readonly string[],
): Promise<string[]> {
  if (groupIds.length === 0) return [];
  const rows = await executor
    .selectDistinct({ userId: teamMemberTable.userId })
    .from(teamMemberTable)
    .innerJoin(teamTable, eq(teamTable.id, teamMemberTable.teamId))
    .innerJoin(
      workspaceUserTable,
      and(
        eq(workspaceUserTable.userId, teamMemberTable.userId),
        eq(workspaceUserTable.workspaceId, workspaceId),
      ),
    )
    .where(
      and(
        eq(teamTable.workspaceId, workspaceId),
        inArray(teamMemberTable.teamId, [...new Set(groupIds)]),
      ),
    );
  return rows.map((row) => row.userId);
}

async function groupRow(tx: Tx | typeof db, workspaceId: string, id: string) {
  const [row] = await tx
    .select()
    .from(teamTable)
    .where(and(eq(teamTable.id, id), eq(teamTable.workspaceId, workspaceId)))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: GROUP_NOT_FOUND });
  return row;
}

/** Every group of the workspace, by name, with its current members. */
export async function listGroups(
  workspaceId: string,
): Promise<WorkspaceGroup[]> {
  const groups = await db
    .select({
      id: teamTable.id,
      name: teamTable.name,
      createdAt: teamTable.createdAt,
    })
    .from(teamTable)
    .where(eq(teamTable.workspaceId, workspaceId))
    .orderBy(asc(sql`lower(${teamTable.name})`), asc(teamTable.id));
  if (groups.length === 0) return [];
  const members = await db
    .select({ teamId: teamMemberTable.teamId, userId: teamMemberTable.userId })
    .from(teamMemberTable)
    .innerJoin(
      workspaceUserTable,
      and(
        eq(workspaceUserTable.userId, teamMemberTable.userId),
        eq(workspaceUserTable.workspaceId, workspaceId),
      ),
    )
    .where(
      inArray(
        teamMemberTable.teamId,
        groups.map((group) => group.id),
      ),
    )
    .orderBy(asc(teamMemberTable.createdAt), asc(teamMemberTable.id));
  const byGroup = new Map<string, string[]>();
  for (const row of members) {
    const list = byGroup.get(row.teamId) ?? [];
    if (!list.includes(row.userId)) list.push(row.userId);
    byGroup.set(row.teamId, list);
  }
  return groups.map((group) => ({
    ...group,
    memberIds: byGroup.get(group.id) ?? [],
  }));
}

async function oneGroup(workspaceId: string, id: string) {
  const group = (await listGroups(workspaceId)).find((g) => g.id === id);
  if (!group) throw new HTTPException(404, { message: GROUP_NOT_FOUND });
  return group;
}

async function writeMembers(
  tx: Tx,
  groupId: string,
  memberIds: readonly string[],
) {
  await tx.delete(teamMemberTable).where(eq(teamMemberTable.teamId, groupId));
  if (memberIds.length === 0) return;
  const now = Date.now();
  await tx.insert(teamMemberTable).values(
    memberIds.map((userId, index) => ({
      id: createId(),
      teamId: groupId,
      userId,
      // Keeps the order the list was given in.
      createdAt: new Date(now + index),
    })),
  );
}

export async function createGroup(input: {
  workspaceId: string;
  userId: string;
  name: string;
  memberIds?: readonly string[];
}): Promise<WorkspaceGroup> {
  const { workspaceId } = input;
  const name = input.name.trim();
  const id = await db.transaction(async (tx) => {
    await lockNames(tx, workspaceId);
    const [total] = await tx
      .select({ value: count() })
      .from(teamTable)
      .where(eq(teamTable.workspaceId, workspaceId));
    if ((total?.value ?? 0) >= MAX_GROUPS) {
      throw new HTTPException(422, { message: GROUP_LIMIT });
    }
    if (await nameTaken(tx, workspaceId, name)) {
      throw new HTTPException(409, { message: GROUP_NAME_TAKEN });
    }
    const members = await membersOnly(tx, workspaceId, input.memberIds ?? []);
    const groupId = createId();
    await tx.insert(teamTable).values({
      id: groupId,
      name,
      workspaceId,
      createdAt: new Date(),
    });
    await writeMembers(tx, groupId, members);
    return groupId;
  });
  const group = await oneGroup(workspaceId, id);
  await publishEvent("workspace_group.created", {
    workspaceId,
    groupId: id,
    userId: input.userId,
  });
  await recordAudit({
    workspaceId,
    action: "group.created",
    target: { type: "group", id, label: name },
    metadata: { memberCount: group.memberIds.length },
  });
  return group;
}

export async function renameGroup(input: {
  workspaceId: string;
  groupId: string;
  userId: string;
  name: string;
}): Promise<WorkspaceGroup> {
  const { workspaceId, groupId } = input;
  const name = input.name.trim();
  const before = await db.transaction(async (tx) => {
    await lockNames(tx, workspaceId);
    const row = await groupRow(tx, workspaceId, groupId);
    if (await nameTaken(tx, workspaceId, name, groupId)) {
      throw new HTTPException(409, { message: GROUP_NAME_TAKEN });
    }
    await tx.update(teamTable).set({ name }).where(eq(teamTable.id, groupId));
    return row.name;
  });
  if (before !== name) {
    await publishEvent("workspace_group.updated", {
      workspaceId,
      groupId,
      userId: input.userId,
    });
    await recordAudit({
      workspaceId,
      action: "group.renamed",
      target: { type: "group", id: groupId, label: name },
      metadata: { from: before, to: name },
    });
  }
  return oneGroup(workspaceId, groupId);
}

export async function setGroupMembers(input: {
  workspaceId: string;
  groupId: string;
  userId: string;
  memberIds: readonly string[];
}): Promise<WorkspaceGroup> {
  const { workspaceId, groupId } = input;
  const previous = (await oneGroup(workspaceId, groupId)).memberIds;
  const row = await db.transaction(async (tx) => {
    const group = await groupRow(tx, workspaceId, groupId);
    // One change of a group's members at a time.
    await tx.execute(
      sql`SELECT id FROM ${teamTable} WHERE ${teamTable.id} = ${groupId} FOR UPDATE`,
    );
    const members = await membersOnly(tx, workspaceId, input.memberIds);
    await writeMembers(tx, groupId, members);
    return group;
  });
  const group = await oneGroup(workspaceId, groupId);
  const added = group.memberIds.filter((id) => !previous.includes(id));
  const removed = previous.filter((id) => !group.memberIds.includes(id));
  if (added.length > 0 || removed.length > 0) {
    await publishEvent("workspace_group.members_changed", {
      workspaceId,
      groupId,
      userId: input.userId,
    });
    await recordAudit({
      workspaceId,
      action: "group.members_changed",
      target: { type: "group", id: groupId, label: row.name },
      metadata: { added, removed },
    });
  }
  return group;
}

export async function deleteGroup(input: {
  workspaceId: string;
  groupId: string;
  userId: string;
}) {
  const { workspaceId, groupId } = input;
  const row = await groupRow(db, workspaceId, groupId);
  // Like departments: a policy must never lose its approvers unnoticed.
  const [policy] = await db
    .select({ id: approvalPolicyTable.id })
    .from(approvalPolicyTable)
    .where(
      and(
        eq(approvalPolicyTable.workspaceId, workspaceId),
        sql`${approvalPolicyTable.approverGroupIds} @> ${JSON.stringify([groupId])}::jsonb`,
      ),
    )
    .limit(1);
  if (policy) throw new HTTPException(409, { message: GROUP_APPROVES });
  await db
    .delete(teamTable)
    .where(
      and(eq(teamTable.id, groupId), eq(teamTable.workspaceId, workspaceId)),
    );
  await publishEvent("workspace_group.deleted", {
    workspaceId,
    groupId,
    userId: input.userId,
  });
  await recordAudit({
    workspaceId,
    action: "group.deleted",
    target: { type: "group", id: groupId, label: row.name },
  });
  return { id: groupId, deleted: true as const };
}
