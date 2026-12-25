import { eq } from "drizzle-orm";
import db from "../database";
import { workspaceUserTable } from "../database/schema";
import {
  builtInRoleStatements,
  customRoleStatements,
} from "./require-workspace-permission";

/**
 * Members of the workspace whose role grants every action in `needed`: the
 * audience of a realtime hint about a module's records. Each role is read
 * once, however many members hold it.
 */
export async function memberIdsWith(
  workspaceId: string,
  needed: Record<string, readonly string[]>,
  executor: Pick<typeof db, "select"> = db,
): Promise<string[]> {
  const members = await executor
    .select({
      userId: workspaceUserTable.userId,
      role: workspaceUserTable.role,
    })
    .from(workspaceUserTable)
    .where(eq(workspaceUserTable.workspaceId, workspaceId));
  const byRole = new Map<string, boolean>();
  const ids = new Set<string>();
  for (const member of members) {
    const role = member.role ?? "";
    let allowed = byRole.get(role);
    if (allowed === undefined) {
      const statements =
        (await customRoleStatements(workspaceId, role, executor)) ??
        builtInRoleStatements(role);
      allowed = Object.entries(needed).every(([resource, actions]) =>
        actions.every((action) => statements?.[resource]?.includes(action)),
      );
      byRole.set(role, allowed);
    }
    if (allowed) ids.add(member.userId);
  }
  return [...ids];
}
