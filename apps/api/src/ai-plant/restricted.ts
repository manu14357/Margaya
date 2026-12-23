import { eq, inArray } from "drizzle-orm";
import db from "../database";
import {
  maintenanceOrderTable,
  taskTable,
  workOrderTable,
} from "../database/schema";

import type { PlantReader } from "./ask";

/**
 * The restricted projects whose orders may stand behind a sum over many
 * (OEE, a control chart, a machine's life). Named with the call, so that it
 * is routed as restricted data.
 */
export async function restrictedOrderProjects(
  reader: PlantReader,
): Promise<string[]> {
  const ids = [...reader.scope.restrictedProjectIds];
  if (ids.length === 0) return [];
  const [work, maintenance] = await Promise.all([
    db
      .selectDistinct({ projectId: taskTable.projectId })
      .from(workOrderTable)
      .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
      .where(inArray(taskTable.projectId, ids)),
    db
      .selectDistinct({ projectId: taskTable.projectId })
      .from(maintenanceOrderTable)
      .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
      .where(inArray(taskTable.projectId, ids)),
  ]);
  return [
    ...new Set([...work, ...maintenance].map(({ projectId }) => projectId)),
  ];
}
