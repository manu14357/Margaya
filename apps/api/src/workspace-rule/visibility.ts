import { and, inArray, ne } from "drizzle-orm";
import { memberStatements, satisfies } from "../ai-agent/rights";
import { getAppRecordType } from "../app-record/registry";
import db from "../database";
import { userTable } from "../database/schema";
import { hiddenProjectIds, isWorkspaceGuest } from "../project/visibility";
import { projectsCappedForUser } from "../utils/require-workspace-permission";
import { type LoadedRecord, recordKind } from "./triggers";

// Who may see a rule's record. The rule's owner must, or the rule does not
// run; a notify action only reaches people who may. The same checks a
// person's request passes: a member and no guest (app records are outside
// every project), the record type's read permission in the workspace and in
// every project the record is tied to, those projects visible to them, and
// the type's own finer rule.

export async function canSeeRecord(
  userId: string,
  record: LoadedRecord,
): Promise<boolean> {
  const { workspaceId, recordType, recordId } = record.hit;
  const rights = await memberStatements(workspaceId, userId);
  if (!rights) return false;
  if (await isWorkspaceGuest(userId, workspaceId)) return false;
  const { read } = recordKind(recordType);
  if (!satisfies(rights, read)) return false;
  const hidden = new Set([
    ...(await hiddenProjectIds(userId, workspaceId)),
    ...(await projectsCappedForUser(userId, workspaceId, [read])),
  ]);
  if (record.projectIds.some((projectId) => hidden.has(projectId))) {
    return false;
  }
  const definition = getAppRecordType(recordType);
  if (definition?.canView) {
    const allowed = await definition.canView(
      { userId, workspaceId, hiddenProjectIds: hidden },
      [recordId],
    );
    if (!allowed.has(recordId)) return false;
  }
  return true;
}

/** The people of `userIds` who are humans and may see the record. */
export async function humansWhoSee(
  userIds: readonly string[],
  record: LoadedRecord,
): Promise<string[]> {
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return [];
  // Agents read no inbox; they are never notified.
  const humans = await db
    .select({ id: userTable.id })
    .from(userTable)
    .where(and(inArray(userTable.id, unique), ne(userTable.kind, "agent")));
  const out: string[] = [];
  for (const { id } of humans) {
    if (await canSeeRecord(id, record)) out.push(id);
  }
  return out;
}
