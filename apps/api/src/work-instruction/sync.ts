import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  taskTable,
  workInstructionRunTable,
  workInstructionTable,
  workInstructionVersionTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { publishProductionChange } from "../production/platform";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import type { PostingContext, Transaction } from "../utils/posting";
import { orderHistory } from "../work-order/action";
import { lockOperation } from "../work-order/service";

// A new published version of an instruction reaches the work. An
// operation nobody started (no time, no run, not begun) takes it at once.
// One that is running keeps the version it started with; it is offered the
// new one, and someone who may edit the order accepts it.

const OPEN_ORDER = ["draft", "released", "in_progress", "paused"] as const;

/** Inside publishVersion's transaction. Answers the orders it changed. */
export async function syncInstructionToWork(
  tx: Transaction,
  input: { instructionId: string; versionId: string },
): Promise<{ workspaceId: string; orderId: string; projectId: string }[]> {
  const candidates = await tx
    .select({
      id: workOrderOperationTable.id,
      workspaceId: workOrderOperationTable.workspaceId,
      orderId: workOrderOperationTable.workOrderId,
      projectId: taskTable.projectId,
    })
    .from(workOrderOperationTable)
    .innerJoin(
      workInstructionVersionTable,
      eq(
        workInstructionVersionTable.id,
        workOrderOperationTable.instructionVersionId,
      ),
    )
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderOperationTable.workOrderId),
    )
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .where(
      and(
        eq(workInstructionVersionTable.instructionId, input.instructionId),
        ne(workOrderOperationTable.instructionVersionId, input.versionId),
        inArray(workOrderOperationTable.status, ["waiting", "ready"]),
        isNull(workOrderOperationTable.startedAt),
        inArray(workOrderTable.status, [...OPEN_ORDER]),
        sql`not exists (select 1 from ${workInstructionRunTable} where ${workInstructionRunTable.operationId} = ${workOrderOperationTable.id})`,
      ),
    );
  if (candidates.length === 0) return [];
  await tx
    .update(workOrderOperationTable)
    .set({ instructionVersionId: input.versionId })
    .where(
      inArray(
        workOrderOperationTable.id,
        candidates.map(({ id }) => id),
      ),
    );
  const orders = new Map<
    string,
    { workspaceId: string; orderId: string; projectId: string }
  >();
  for (const row of candidates) orders.set(row.orderId, row);
  return [...orders.values()];
}

/** After the commit: the orders that took the new version refetch. */
export async function announceSyncedWork(
  orders: readonly {
    workspaceId: string;
    orderId: string;
    projectId: string;
  }[],
): Promise<void> {
  for (const order of orders) {
    await publishProductionChange({
      workspaceId: order.workspaceId,
      recordType: WORK_ORDER_RECORD_TYPE,
      recordId: order.orderId,
      projectId: order.projectId,
    });
  }
}

export type NewerInstruction = {
  instructionId: string;
  name: string;
  currentVersion: number;
  versionId: string;
  version: number;
};

/** The newer published version a running operation is offered, if any. */
export async function newerInstruction(
  executor: Executor,
  operation: { instructionVersionId: string | null; status: string },
): Promise<NewerInstruction | null> {
  if (!operation.instructionVersionId) return null;
  if (operation.status === "done" || operation.status === "cancelled") {
    return null;
  }
  const [current] = await executor
    .select({
      instructionId: workInstructionVersionTable.instructionId,
      version: workInstructionVersionTable.version,
      name: workInstructionTable.name,
    })
    .from(workInstructionVersionTable)
    .innerJoin(
      workInstructionTable,
      eq(workInstructionTable.id, workInstructionVersionTable.instructionId),
    )
    .where(eq(workInstructionVersionTable.id, operation.instructionVersionId))
    .limit(1);
  if (!current) return null;
  const [published] = await executor
    .select({
      id: workInstructionVersionTable.id,
      version: workInstructionVersionTable.version,
    })
    .from(workInstructionVersionTable)
    .where(
      and(
        eq(workInstructionVersionTable.instructionId, current.instructionId),
        eq(workInstructionVersionTable.status, "published"),
      ),
    )
    .orderBy(desc(workInstructionVersionTable.version))
    .limit(1);
  if (!published || published.id === operation.instructionVersionId) {
    return null;
  }
  if (published.version <= current.version) return null;
  return {
    instructionId: current.instructionId,
    name: current.name,
    currentVersion: current.version,
    versionId: published.id,
    version: published.version,
  };
}

/**
 * A running operation takes the newer version. A run already going keeps
 * the version it started with; the next run uses the new one.
 */
export async function acceptNewerInstruction(
  context: PostingContext,
  input: { workspaceId: string; operationId: string; userId: string },
): Promise<{ version: number }> {
  const { order, operation } = await lockOperation(
    context,
    input.workspaceId,
    input.operationId,
  );
  const newer = await newerInstruction(context.tx, operation);
  if (!newer) {
    throw new HTTPException(409, {
      message: "This operation already uses the newest instruction",
    });
  }
  await context.tx
    .update(workOrderOperationTable)
    .set({ instructionVersionId: newer.versionId })
    .where(eq(workOrderOperationTable.id, operation.id));
  await orderHistory(context, order, input.userId, "instruction_updated", {
    operation: operation.name,
    instruction: newer.name,
    from: newer.currentVersion,
    to: newer.version,
  });
  context.afterCommit(() =>
    publishProductionChange({
      workspaceId: order.workspaceId,
      recordType: WORK_ORDER_RECORD_TYPE,
      recordId: order.id,
      projectId: order.projectId,
      operationId: operation.id,
    }),
  );
  return { version: newer.version };
}
