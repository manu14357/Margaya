import { and, eq, inArray, sql } from "drizzle-orm";
import { registerAppRecordType } from "../app-record/registry";
import db from "../database";
import {
  taskTable,
  workOrderOperationTable,
  workOrderStepRecordTable,
  workOrderStepTable,
  workOrderTable,
} from "../database/schema";
import { PRODUCTION_APP_KEY } from "../production/types";
import { isRunning } from "../work-order/status";
import { OPERATION_RECORD_TYPE } from "./types";

// An operation is a record only for the photos and files added at the floor.
// It follows the project of its order, takes files while the order is on the
// floor, and is found through its order, not by search.

const operations = workOrderOperationTable;

const load = (workspaceId: string, ids: readonly string[]) =>
  db
    .select({
      id: operations.id,
      name: operations.name,
      status: operations.status,
      createdAt: operations.createdAt,
      number: workOrderTable.number,
      orderStatus: workOrderTable.status,
      projectId: taskTable.projectId,
    })
    .from(operations)
    .innerJoin(workOrderTable, eq(workOrderTable.id, operations.workOrderId))
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .where(
      and(
        eq(operations.workspaceId, workspaceId),
        inArray(operations.id, [...ids]),
      ),
    );

registerAppRecordType({
  type: OPERATION_RECORD_TYPE,
  appKey: PRODUCTION_APP_KEY,
  icon: "factory",
  permissions: {
    read: { work_order: ["read"] },
    update: { work_order: ["report"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await load(workspaceId, ids);
    return new Map(
      rows.map((row) => [
        row.id,
        {
          id: row.id,
          number: row.number,
          title: row.name,
          status: row.status,
          path: `production/floor/operations/${row.id}`,
          archived: row.status === "done" || row.status === "cancelled",
          createdAt: row.createdAt,
          projectId: row.projectId,
        },
      ]),
    );
  },
  canEdit: async (viewer, recordId) => {
    const [row] = await load(viewer.workspaceId, [recordId]);
    return !!row && isRunning(row.orderStatus) && row.status !== "cancelled";
  },
  // A photo that answers a step stays with the answer.
  fileInUse: async (reader, recordId, fileId) => {
    const [used] = await reader
      .select({ id: workOrderStepRecordTable.id })
      .from(workOrderStepRecordTable)
      .innerJoin(
        workOrderStepTable,
        eq(workOrderStepTable.id, workOrderStepRecordTable.stepId),
      )
      .where(
        and(
          eq(workOrderStepTable.operationId, recordId),
          sql`${workOrderStepRecordTable.answer}->>'fileId' = ${fileId}`,
        ),
      )
      .limit(1);
    return Boolean(used);
  },
});
