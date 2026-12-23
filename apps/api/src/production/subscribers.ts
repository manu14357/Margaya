import { subscribeToEvent } from "../events";
import { WORK_INSTRUCTION_EVENTS } from "../work-instruction/types";
import { hintRecordReaders, type Need } from "../ws/record-hints";
import {
  MATERIAL_REQUEST_EVENTS,
  OPERATION_BATCH_EVENTS,
  PRODUCTION_CHANGED_EVENT,
  type ProductionChangedEvent,
  type ProductionRecordEvent,
  type ProductionRecordType,
  WORK_ORDER_EVENTS,
  type WorkOrderEvent,
} from "./types";

// The Production app's realtime hint: PRODUCTION_CHANGED with the record's
// type and id, never a cost, to members who may read that kind of record and
// see the project of the order. Bursts are coalesced (ws/record-hints.ts).

const READ_PERMISSION: Record<ProductionRecordType, Need> = {
  work_order: { work_order: ["read"] },
  work_instruction: { work_instruction: ["read"] },
  operation_batch: { work_order: ["read"] },
  material_request: { work_order: ["read"] },
};

void subscribeToEvent<ProductionChangedEvent>(
  PRODUCTION_CHANGED_EVENT,
  async (data) => {
    const needed = data && READ_PERMISSION[data.recordType];
    if (!needed) return;
    // The warehouse works the material requests too.
    const needs =
      data.recordType === "material_request"
        ? [needed, { stock: ["read"] }]
        : needed;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "PRODUCTION_CHANGED",
        recordType: data.recordType,
        recordId: data.recordId,
        projectId: data.projectId,
      },
      needs,
    );
  },
);

// Batches and material requests by their named events.
for (const [recordType, names] of [
  ["operation_batch", Object.values(OPERATION_BATCH_EVENTS)],
  ["material_request", Object.values(MATERIAL_REQUEST_EVENTS)],
] as const) {
  for (const name of names) {
    void subscribeToEvent<ProductionRecordEvent>(name, async (data) => {
      if (!data?.workspaceId || !data.recordId) return;
      await hintRecordReaders(
        {
          workspaceId: data.workspaceId,
          type: "PRODUCTION_CHANGED",
          recordType,
          recordId: data.recordId,
          projectId: data.projectIds?.length === 1 ? data.projectIds[0] : null,
        },
        recordType === "material_request"
          ? [READ_PERMISSION[recordType], { stock: ["read"] }]
          : READ_PERMISSION[recordType],
      );
    });
  }
}

// The named events reach the same screens even where a writer publishes no
// production.changed; a pair for one record within the window is one hint.
for (const name of Object.values(WORK_ORDER_EVENTS)) {
  void subscribeToEvent<WorkOrderEvent>(name, async (data) => {
    if (!data?.workspaceId || !data.workOrder?.id) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "PRODUCTION_CHANGED",
        recordType: "work_order",
        recordId: data.workOrder.id,
        projectId: data.projectId,
      },
      READ_PERMISSION.work_order,
    );
  });
}

for (const name of Object.values(WORK_INSTRUCTION_EVENTS)) {
  void subscribeToEvent<{ workspaceId?: string; instructionId?: string }>(
    name,
    async (data) => {
      if (!data?.workspaceId || !data.instructionId) return;
      await hintRecordReaders(
        {
          workspaceId: data.workspaceId,
          type: "PRODUCTION_CHANGED",
          recordType: "work_instruction",
          recordId: data.instructionId,
        },
        READ_PERMISSION.work_instruction,
      );
    },
  );
}

// Settings and reasons touch no single record.
for (const name of [
  "production.settings_updated",
  "production.reasons_changed",
]) {
  void subscribeToEvent<{ workspaceId?: string }>(name, async (data) => {
    if (!data?.workspaceId) return;
    await hintRecordReaders(
      { workspaceId: data.workspaceId, type: "PRODUCTION_CHANGED" },
      [READ_PERMISSION.work_order, READ_PERMISSION.work_instruction],
    );
  });
}
