import { subscribeToEvent } from "../events";
import { hintRecordReaders } from "../ws/record-hints";
import { PARTS_CHANGED_EVENT, type PartsChangedEvent } from "./spare-parts";

// Spare parts changed on a plan or an order: MAINTENANCE_CHANGED with the
// plan's or the order's id, to members who may read maintenance and see its
// project. Quantities never travel; screens refetch. The stock a part issue
// moved has its own STOCK_CHANGED hint from Inventory.

void subscribeToEvent<PartsChangedEvent>(PARTS_CHANGED_EVENT, async (data) => {
  if (!data?.workspaceId) return;
  // An order lives in a project; without one nobody is told.
  if (data.orderId && !data.projectId) return;
  await hintRecordReaders(
    {
      workspaceId: data.workspaceId,
      type: "MAINTENANCE_CHANGED",
      recordType: data.orderId ? "maintenance_order" : "maintenance_plan",
      recordId: data.orderId ?? data.planId ?? null,
      projectId: data.projectId,
    },
    [{ maintenance: ["read"] }],
  );
});
