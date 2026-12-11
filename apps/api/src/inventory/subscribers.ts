import { subscribeToEvent } from "../events";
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
// INVENTORY_CHANGED_EVENT, which sends the same hint without ids.

async function sendHint(
  workspaceId: string,
  ids: { itemIds?: string[]; binIds?: string[] },
) {
  const hint = { type: "STOCK_CHANGED", workspaceId, ...ids };
  for (const userId of await memberIdsWith(workspaceId, { stock: ["read"] })) {
    broadcastToUser(userId, hint);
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
