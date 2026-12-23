import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { taskExportTable } from "../database/schema";
import { publishExportStatus } from "../task-export/events";
import type { TaskExportRow } from "../task-export/job";
import { kickExportRunner } from "../task-export/runner";
import { toTaskExportResponses } from "../task-export/serialize";
import {
  LOCK_NAMESPACE,
  lockUserWorkspaceList,
} from "../utils/user-workspace-lock";

export const BACKUP_RUNNING =
  "A backup of this workspace is already being made. Wait for it to finish.";

/** Backups listed at once; older ones expire with the export retention. */
export const BACKUP_LIST_LIMIT = 50;

/**
 * Queues a backup on the export queue (kind "backup"), one at a time per
 * workspace. The runner checks again that the requester is still an owner.
 */
export async function createWorkspaceBackup(input: {
  workspaceId: string;
  userId: string;
  includeFiles: boolean;
}): Promise<TaskExportRow> {
  const row = await db.transaction(async (tx) => {
    await lockUserWorkspaceList(
      tx,
      LOCK_NAMESPACE.taskExport,
      "workspace-backup",
      input.workspaceId,
    );
    const [active] = await tx
      .select({ count: sql<number>`count(*)::int`.mapWith(Number) })
      .from(taskExportTable)
      .where(
        and(
          eq(taskExportTable.workspaceId, input.workspaceId),
          eq(taskExportTable.kind, "backup"),
          inArray(taskExportTable.status, ["queued", "processing"]),
        ),
      );
    if ((active?.count ?? 0) > 0) {
      throw new HTTPException(409, { message: BACKUP_RUNNING });
    }
    const [inserted] = await tx
      .insert(taskExportTable)
      .values({
        workspaceId: input.workspaceId,
        requestedBy: input.userId,
        kind: "backup",
        format: "json",
        projectIds: [],
        includeArchived: true,
        includeFiles: input.includeFiles,
      })
      .returning();
    if (!inserted) throw new Error("Failed to create the backup");
    return inserted;
  });
  await publishExportStatus(row, "queued");
  void kickExportRunner();
  return row;
}

/** The workspace's backups, newest first, whoever made them. */
export async function listWorkspaceBackups(workspaceId: string) {
  const rows = await db
    .select()
    .from(taskExportTable)
    .where(
      and(
        eq(taskExportTable.workspaceId, workspaceId),
        eq(taskExportTable.kind, "backup"),
      ),
    )
    .orderBy(desc(taskExportTable.createdAt), desc(taskExportTable.id))
    .limit(BACKUP_LIST_LIMIT);
  return { items: await toTaskExportResponses(rows) };
}
