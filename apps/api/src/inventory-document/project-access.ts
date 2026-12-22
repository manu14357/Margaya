import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { type InventorySourceType, taskTable } from "../database/schema";
import { requestHiddenProjectIds } from "../project/visibility";
import { assertProjectPermission } from "../utils/project-permission-probe";
import type { DocumentRow } from "./lines";
import { documentSource } from "./sources";
import type { DocumentRights } from "./status";

// A stock document belongs to no project itself, but the task it answers or
// the record it came from can. The routes' guards know only the workspace
// role; this asks again in that project. Jobs and other features that write
// documents have their own checks and don't pass here.

/** Records that live on a task: their own routes ask the project role too. */
const ON_A_TASK: ReadonlySet<InventorySourceType> = new Set([
  "work_order",
  "service_job",
  "maintenance_order",
]);

/** The task's project; null without a task. */
export async function projectOfTask(taskId: string | null | undefined) {
  if (!taskId) return null;
  const [task] = await db
    .select({ projectId: taskTable.projectId })
    .from(taskTable)
    .where(eq(taskTable.id, taskId))
    .limit(1);
  return task?.projectId ?? null;
}

async function projectOfSource({
  workspaceId,
  sourceType,
  sourceId,
}: Pick<DocumentRow, "workspaceId" | "sourceType" | "sourceId">) {
  if (!sourceType || !sourceId) return null;
  const found = await documentSource(sourceType)?.label(workspaceId, [
    sourceId,
  ]);
  return found?.get(sourceId)?.projectId ?? null;
}

/**
 * 404 when the document's project is hidden from the caller, 403 when their
 * project role lacks one of `rights` there. A purchase order only hides with
 * its project: its own routes ask for no project role either.
 */
export async function assertDocumentProject(
  c: Context,
  document: Pick<
    DocumentRow,
    "workspaceId" | "taskId" | "sourceType" | "sourceId"
  >,
  rights: readonly (keyof DocumentRights)[],
  notFound: string,
) {
  const [ofTask, ofSource] = await Promise.all([
    projectOfTask(document.taskId),
    projectOfSource(document),
  ]);
  const asked = new Set<string>();
  if (ofTask) asked.add(ofTask);
  if (ofSource) {
    if (document.sourceType && ON_A_TASK.has(document.sourceType)) {
      asked.add(ofSource);
    } else if ((await requestHiddenProjectIds(c)).includes(ofSource)) {
      throw new HTTPException(404, { message: notFound });
    }
  }
  for (const projectId of asked) {
    await assertProjectPermission(
      c,
      projectId,
      { stock: [...rights] },
      { notFound, forbidden: "Insufficient permissions" },
    );
  }
}
