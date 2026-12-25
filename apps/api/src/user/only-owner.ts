import { and, eq, inArray, isNull } from "drizzle-orm";
import db from "../database";
import {
  userTable,
  workspaceTable,
  workspaceUserTable,
} from "../database/schema";
import { bannedNow } from "../utils/banned-now";
import { hasOwnerRole } from "./account-deletion";

export type OnlyOwnedWorkspace = {
  id: string;
  name: string;
  /** Other people are in it, so they would be left without an owner. */
  shared: boolean;
};

/** An owner who can look after the workspace: a banned one can't sign in. */
export function isActiveOwner(member: { role: string; banned: boolean }) {
  return !member.banned && hasOwnerRole(member.role);
}

/**
 * The workspaces whose only owner this person is, by name. An owner who is
 * banned (also by a SCIM deactivation) can't look after it, so they don't
 * count. A workspace already waiting for its deletion is left out: it needs no
 * new owner.
 */
export async function onlyOwnedWorkspaces(
  userId: string,
): Promise<OnlyOwnedWorkspace[]> {
  const own = await db
    .select({
      id: workspaceTable.id,
      name: workspaceTable.name,
      role: workspaceUserTable.role,
    })
    .from(workspaceUserTable)
    .innerJoin(
      workspaceTable,
      eq(workspaceTable.id, workspaceUserTable.workspaceId),
    )
    .where(
      and(
        eq(workspaceUserTable.userId, userId),
        isNull(workspaceTable.deletionDueAt),
      ),
    )
    .orderBy(workspaceTable.name, workspaceTable.id);
  const owned = own.filter(({ role }) => hasOwnerRole(role));
  if (owned.length === 0) return [];
  const members = await db
    .select({
      workspaceId: workspaceUserTable.workspaceId,
      userId: workspaceUserTable.userId,
      role: workspaceUserTable.role,
      banned: bannedNow,
    })
    .from(workspaceUserTable)
    .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
    .where(
      inArray(
        workspaceUserTable.workspaceId,
        owned.map(({ id }) => id),
      ),
    );
  return owned.flatMap(({ id, name }) => {
    const others = members.filter(
      (member) => member.workspaceId === id && member.userId !== userId,
    );
    if (others.some(isActiveOwner)) return [];
    return [{ id, name, shared: others.length > 0 }];
  });
}

/**
 * Audit details of a ban: the workspaces whose people have no owner who can
 * sign in until it is lifted. Null when there are none.
 */
export async function withoutOwnerDetails(
  userId: string,
): Promise<{ withoutOwner: string[] } | null> {
  const names = (await onlyOwnedWorkspaces(userId))
    .filter(({ shared }) => shared)
    .map(({ name }) => name);
  return names.length > 0 ? { withoutOwner: names } : null;
}
