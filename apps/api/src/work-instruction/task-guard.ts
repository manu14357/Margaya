import { and, eq, inArray, isNull, ne, or } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  columnTable,
  taskTable,
  workInstructionTaskTable,
} from "../database/schema";
import { PRODUCTION_APP_KEY } from "../production/types";
import { workspaceAppEnabledCondition } from "../workspace-app/gate";
import { taskInstructionProblems } from "./service";

/**
 * Refuses completing tasks whose required work instruction nobody finished
 * (409). Tasks that are completed already pass, and so does everything while
 * the Production app is off: nobody could finish an instruction then. One
 * indexed lookup for tasks without an instruction.
 */
export async function assertTaskInstructionsFinished(
  taskIds: readonly string[],
): Promise<void> {
  if (taskIds.length === 0) return;
  const linked = await db
    .select({ taskId: workInstructionTaskTable.taskId })
    .from(workInstructionTaskTable)
    .innerJoin(taskTable, eq(taskTable.id, workInstructionTaskTable.taskId))
    .leftJoin(columnTable, eq(columnTable.id, taskTable.columnId))
    .where(
      and(
        inArray(workInstructionTaskTable.taskId, [...taskIds]),
        eq(workInstructionTaskTable.required, true),
        or(isNull(columnTable.id), ne(columnTable.group, "completed")),
        workspaceAppEnabledCondition(
          PRODUCTION_APP_KEY,
          workInstructionTaskTable.workspaceId,
        ),
      ),
    );
  for (const { taskId } of linked) {
    const [problem] = await taskInstructionProblems(db, taskId);
    if (!problem) continue;
    const name = String(problem.values?.name ?? "");
    throw new HTTPException(409, {
      message:
        taskIds.length > 1
          ? `Some of these tasks have a required work instruction that is not finished yet: "${name}". Finish it before completing them.`
          : `The work instruction "${name}" is required. Finish it before completing this task.`,
    });
  }
}
