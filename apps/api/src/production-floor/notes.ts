import {
  publishProductionChange,
  publishWorkOrderEvent,
  recordEvent,
} from "../production/platform";
import {
  WORK_ORDER_RECORD_TYPE,
  type WorkOrderEvent,
  type WorkOrderEventName,
} from "../production/types";
import {
  acknowledgementChanges,
  type PostingContext,
  type PostingProblem,
} from "../utils/posting";
import type { WorkOrderRow } from "../work-order/service";
import type { Place } from "./gates";

// What a floor action leaves behind: history on the order, and after the
// commit a hint to open screens and, for real work, an event for the rest.

/** After the commit: open screens refetch; with a name, the outside hears. */
export function announce(
  context: PostingContext,
  { order, operation }: Place,
  userId: string | null,
  name?: WorkOrderEventName,
  extra: Pick<WorkOrderEvent, "report"> = {},
) {
  context.afterCommit(() =>
    publishProductionChange({
      workspaceId: order.workspaceId,
      recordType: WORK_ORDER_RECORD_TYPE,
      recordId: order.id,
      projectId: order.projectId,
      operationId: operation.id,
      workCenterId: operation.workCenterId,
    }),
  );
  if (!name) return;
  context.afterCommit(() =>
    publishWorkOrderEvent(name, {
      workspaceId: order.workspaceId,
      projectId: order.projectId,
      taskId: order.taskId,
      userId,
      workOrder: { id: order.id, number: order.number, status: order.status },
      operation: {
        id: operation.id,
        name: operation.name,
        workCenterId: operation.workCenterId,
      },
      ...extra,
    }),
  );
}

export function remember(
  context: PostingContext,
  order: WorkOrderRow,
  userId: string,
  action: string,
  changes: Parameters<typeof recordEvent>[1]["changes"],
) {
  return recordEvent(context.tx, {
    workspaceId: order.workspaceId,
    recordType: WORK_ORDER_RECORD_TYPE,
    recordId: order.id,
    action,
    actorId: userId,
    changes,
  });
}

export async function rememberWarnings(
  context: PostingContext,
  order: WorkOrderRow,
  userId: string,
  acknowledged: readonly PostingProblem[],
) {
  if (acknowledged.length === 0) return;
  await remember(
    context,
    order,
    userId,
    "warnings_acknowledged",
    acknowledgementChanges(acknowledged),
  );
}
