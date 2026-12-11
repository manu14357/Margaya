import { eq } from "drizzle-orm";
import db from "../../database";
import {
  timeEntryTable,
  userTable,
  workCenterTable,
  workOrderOperationTable,
} from "../../database/schema";

async function getTimeEntriesByTaskId(taskId: string) {
  const timeEntries = await db
    .select({
      id: timeEntryTable.id,
      taskId: timeEntryTable.taskId,
      userId: timeEntryTable.userId,
      userName: userTable.name,
      description: timeEntryTable.description,
      startTime: timeEntryTable.startTime,
      endTime: timeEntryTable.endTime,
      duration: timeEntryTable.duration,
      billable: timeEntryTable.billable,
      operationId: timeEntryTable.operationId,
      operationName: workOrderOperationTable.name,
      workKind: timeEntryTable.workKind,
      workCenterId: timeEntryTable.workCenterId,
      workCenterName: workCenterTable.name,
      createdAt: timeEntryTable.createdAt,
      updatedAt: timeEntryTable.updatedAt,
    })
    .from(timeEntryTable)
    .leftJoin(userTable, eq(timeEntryTable.userId, userTable.id))
    .leftJoin(
      workOrderOperationTable,
      eq(workOrderOperationTable.id, timeEntryTable.operationId),
    )
    .leftJoin(
      workCenterTable,
      eq(workCenterTable.id, timeEntryTable.workCenterId),
    )
    .where(eq(timeEntryTable.taskId, taskId))
    .orderBy(timeEntryTable.startTime);

  return timeEntries;
}

export default getTimeEntriesByTaskId;
