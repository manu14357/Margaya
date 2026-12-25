import { and, eq, ne } from "drizzle-orm";
import {
  projectTable,
  serviceContractTable,
  serviceJobTable,
  taskTable,
} from "../database/schema";
import type { Executor } from "./db";
import { getCostingSettings } from "./settings";
import { costingActive } from "./time-cost";

/**
 * Whether new time on the task starts billable when the logger doesn't say.
 * On a service job the job decides: the customer pays for its hours when its
 * coverage is billable or its contract bills at a rate, and they go on its
 * invoice with Costing off too.
 * Elsewhere: the workspace's costing default while Costing is on, else false.
 */
export async function defaultBillableForTask(
  executor: Executor,
  taskId: string,
): Promise<boolean> {
  const [job] = await executor
    .select({
      coverage: serviceJobTable.coverage,
      contractBilling: serviceContractTable.billing,
    })
    .from(serviceJobTable)
    .leftJoin(
      serviceContractTable,
      eq(serviceContractTable.id, serviceJobTable.contractId),
    )
    .where(
      and(
        eq(serviceJobTable.taskId, taskId),
        ne(serviceJobTable.status, "cancelled"),
      ),
    )
    .limit(1);
  if (job) {
    return (
      job.coverage === "billable" ||
      (job.coverage === "contract" && job.contractBilling === "contract_rate")
    );
  }
  const [row] = await executor
    .select({ workspaceId: projectTable.workspaceId })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(eq(taskTable.id, taskId))
    .limit(1);
  if (!row || !(await costingActive(row.workspaceId))) return false;
  return (await getCostingSettings(row.workspaceId, executor)).defaultBillable;
}
