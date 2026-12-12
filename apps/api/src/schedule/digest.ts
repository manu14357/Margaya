import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import db from "../database";
import {
  projectTable,
  scheduleOrderTable,
  taskTable,
  workOrderTable,
  workspaceAppTable,
} from "../database/schema";
import { projectVisibleSql } from "../project/visibility";
import { assigneesOfTasks } from "../task/assignees";
import { memberIdsWith } from "../utils/member-ids-with";
import { group } from "./group";
import { SCHEDULING_APP_KEY } from "./types";

export type LateOrder = {
  id: string;
  number: string;
  dueDate: string | null;
  projectName: string;
};

const MAX_ROWS = 500;

/**
 * The work orders the plan finishes after their due date, for a person's
 * digest: the ones given to them, and for planners those given to nobody.
 * The same people heard about them when they turned late.
 */
export async function lateOrdersOf(
  userId: string,
  workspaceIds: readonly string[],
): Promise<Map<string, LateOrder[]>> {
  const rows =
    workspaceIds.length === 0
      ? []
      : await db
          .select({
            workspaceId: workOrderTable.workspaceId,
            id: workOrderTable.id,
            number: workOrderTable.number,
            dueDate: workOrderTable.dueDate,
            taskId: workOrderTable.taskId,
            projectName: projectTable.name,
          })
          .from(scheduleOrderTable)
          .innerJoin(
            workOrderTable,
            eq(workOrderTable.id, scheduleOrderTable.workOrderId),
          )
          .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
          .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
          .innerJoin(
            workspaceAppTable,
            and(
              eq(workspaceAppTable.workspaceId, workOrderTable.workspaceId),
              eq(workspaceAppTable.appKey, SCHEDULING_APP_KEY),
              eq(workspaceAppTable.enabled, true),
            ),
          )
          .where(
            and(
              inArray(scheduleOrderTable.workspaceId, [...workspaceIds]),
              isNotNull(scheduleOrderTable.lateSince),
              isNull(taskTable.deletedAt),
              isNull(projectTable.deletedAt),
              projectVisibleSql(projectTable.id, userId),
            ),
          )
          .orderBy(asc(workOrderTable.dueDate), asc(workOrderTable.number))
          .limit(MAX_ROWS);
  const late = new Map<string, LateOrder[]>();
  for (const [workspaceId, own] of group(rows, (row) => row.workspaceId)) {
    const may = async (action: "read" | "update") =>
      (
        await memberIdsWith(workspaceId, {
          schedule: [action],
          work_order: ["read"],
        })
      ).includes(userId);
    if (!(await may("read"))) continue;
    const plans = await may("update");
    const assignees = await assigneesOfTasks(own.map(({ taskId }) => taskId));
    const mine = own.filter(({ taskId }) => {
      const people = assignees.get(taskId) ?? [];
      return people.length > 0 ? people.includes(userId) : plans;
    });
    if (mine.length > 0) {
      late.set(
        workspaceId,
        mine.map(({ id, number, dueDate, projectName }) => ({
          id,
          number,
          dueDate,
          projectName,
        })),
      );
    }
  }
  return late;
}
