import { eq } from "drizzle-orm";
import { projectTable, taskTable } from "../database/schema";
import type { Executor } from "./db";
import { getCostingSettings } from "./settings";
import { costingActive } from "./time-cost";

/**
 * Whether new time on the task starts billable when the logger doesn't say:
 * the workspace's costing default while the Costing app is on, else false.
 */
export async function defaultBillableForTask(
  executor: Executor,
  taskId: string,
): Promise<boolean> {
  const [row] = await executor
    .select({ workspaceId: projectTable.workspaceId })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(eq(taskTable.id, taskId))
    .limit(1);
  if (!row || !(await costingActive(row.workspaceId))) return false;
  return (await getCostingSettings(row.workspaceId, executor)).defaultBillable;
}
