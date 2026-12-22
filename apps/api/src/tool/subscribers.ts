import { subscribeToEvent } from "../events";
import type { WorkOrderEvent } from "../production/types";
import { hintRecordReaders } from "../ws/record-hints";
import { countOperationUses } from "./life";
import { TOOL_EVENTS, TOOL_RECORD_TYPE } from "./types";

// The tool crib's realtime hint: MAINTENANCE_CHANGED with record type "tool"
// and the tool's id, to members who may read tools. Never who has it, a
// note or a serial; screens refetch through the routes.

for (const name of Object.values(TOOL_EVENTS)) {
  void subscribeToEvent<{ workspaceId?: string; toolId?: string }>(
    name,
    async (data) => {
      if (!data?.workspaceId || !data.toolId) return;
      await hintRecordReaders(
        {
          workspaceId: data.workspaceId,
          type: "MAINTENANCE_CHANGED",
          recordType: TOOL_RECORD_TYPE,
          recordId: data.toolId,
        },
        { tool: ["read"] },
      );
    },
  );
}

// Tool life from the floor: an operation's reported pieces count on the
// tools named on it that are out to its work order.
void subscribeToEvent<WorkOrderEvent>(
  "work_order.operation_reported",
  async (data) => {
    if (!data?.workspaceId || !data.operation?.id || !data.report) return;
    await countOperationUses({
      workspaceId: data.workspaceId,
      workOrderId: data.workOrder.id,
      operationId: data.operation.id,
      quantity: data.report.quantity,
      userId: data.userId,
    });
  },
);
