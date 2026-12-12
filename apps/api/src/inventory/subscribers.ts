import { subscribeToEvent } from "../events";
import {
  COUNT_CANCELLED_EVENT,
  COUNT_POSTED_EVENT,
} from "../inventory-count/types";
import {
  DOCUMENT_CORRECTED_EVENT,
  DOCUMENT_POSTED_EVENT,
  DOCUMENT_VOIDED_EVENT,
  TRANSFER_SHIPPED_EVENT,
} from "../inventory-document/types";
import { memberIdsWith } from "../utils/member-ids-with";
import { broadcastToUser } from "../ws";
import {
  INVENTORY_CHANGED_EVENT,
  type InventoryChangedEvent,
  STOCK_CHANGED_EVENT,
  type StockChangedEvent,
} from "./types";

// The Inventory app's realtime hint: STOCK_CHANGED with ids only, never
// quantities, to members whose role grants stock:read. Documents, counts,
// locations and settings that change without moving stock publish
// INVENTORY_CHANGED_EVENT, which sends the same hint without ids. People who
// only count or only move stock have the Counts tab and the Scan page open:
// they always get the hint without ids.

async function sendHint(
  workspaceId: string,
  ids: { itemIds?: string[]; binIds?: string[] },
) {
  const hint = { type: "STOCK_CHANGED", workspaceId, ...ids };
  const readers = new Set(
    await memberIdsWith(workspaceId, { stock: ["read"] }),
  );
  for (const userId of readers) broadcastToUser(userId, hint);
  const floor = new Set([
    ...(await memberIdsWith(workspaceId, { stock: ["count"] })),
    ...(await memberIdsWith(workspaceId, { stock: ["move"] })),
  ]);
  for (const userId of floor) {
    if (readers.has(userId)) continue;
    broadcastToUser(userId, { type: "STOCK_CHANGED", workspaceId });
  }
}

void subscribeToEvent<StockChangedEvent>(STOCK_CHANGED_EVENT, async (data) => {
  if (!data?.workspaceId) return;
  // A large import names thousands of items; clients then refetch them all.
  await sendHint(
    data.workspaceId,
    data.itemIds.length <= 100 && data.binIds.length <= 100
      ? { itemIds: data.itemIds, binIds: data.binIds }
      : {},
  );
});

void subscribeToEvent<InventoryChangedEvent>(
  INVENTORY_CHANGED_EVENT,
  async (data) => {
    if (data?.workspaceId) await sendHint(data.workspaceId, {});
  },
);

// A document posted, voided, corrected or shipped, or a count posted or
// cancelled: the lists show the new status even where no stock moved. One
// per action, so no throttle.
for (const name of [
  DOCUMENT_POSTED_EVENT,
  DOCUMENT_VOIDED_EVENT,
  DOCUMENT_CORRECTED_EVENT,
  TRANSFER_SHIPPED_EVENT,
  COUNT_POSTED_EVENT,
  COUNT_CANCELLED_EVENT,
]) {
  void subscribeToEvent<{ workspaceId?: string }>(name, async (data) => {
    if (data?.workspaceId) await sendHint(data.workspaceId, {});
  });
}
