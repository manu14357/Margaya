import { and, eq } from "drizzle-orm";
import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { workspaceUserTable } from "../database/schema";
import { splitRoles } from "../utils/role-ceiling";

// Backups are for workspace owners only: an archive holds everything the
// workspace has, member emails included. Being an owner is a role, not a
// permission an admin could grant a custom role, so it is checked by name,
// on top of workspace:delete (which only owners hold by default).

export const OWNERS_ONLY = "Only workspace owners can make or reach backups";

/** Whether the person is an owner of the workspace right now. */
export async function isWorkspaceOwner(
  userId: string,
  workspaceId: string,
): Promise<boolean> {
  const [member] = await db
    .select({ role: workspaceUserTable.role })
    .from(workspaceUserTable)
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        eq(workspaceUserTable.userId, userId),
      ),
    )
    .limit(1);
  return splitRoles(member?.role).includes("owner");
}

/**
 * Route middleware after a workspaceAccess resolver: 403 unless the caller
 * is an owner. Shared devices never pass.
 */
export async function requireWorkspaceOwner(c: Context, next: Next) {
  const userId = c.get("userId") as string | undefined;
  const workspaceId = c.get("workspaceId") as string | undefined;
  const apiKey = c.get("apiKey") as { sharedDevice?: unknown } | undefined;
  if (
    !userId ||
    !workspaceId ||
    apiKey?.sharedDevice ||
    !(await isWorkspaceOwner(userId, workspaceId))
  ) {
    throw new HTTPException(403, { message: OWNERS_ONLY });
  }
  return next();
}
