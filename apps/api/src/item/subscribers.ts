import { subscribeToEvent } from "../events";
import { memberIdsWith } from "../utils/member-ids-with";
import { broadcastToUser } from "../ws";

// The Items app's realtime hint. Every item event sends ITEMS_CHANGED, with
// the workspace and item ids only, to the members whose role grants
// item:read; others never hear of item changes. Never a task id: a task's
// item links change in a project some readers can't see. Clients refetch through the
// item routes, which check again. broadcastToUser fans out across API
// instances through the Redis adapter when one is configured.

export const ITEM_HINT_EVENTS = [
  "item.created",
  "item.updated",
  "item.deleted",
  "item.revision_created",
  "item.status_changed",
  "item.imported",
  "item.categories_changed",
  "item.settings_changed",
  "item.task_items_changed",
  // Methods change what the item page shows (Lane M's events, ids only).
  "item_method.updated",
  "item_method.activated",
] as const;

/** Members of the workspace whose role grants item:read. */
export function itemReaderIds(workspaceId: string): Promise<string[]> {
  return memberIdsWith(workspaceId, { item: ["read"] });
}

type ItemEvent = { workspaceId?: string; itemId?: string };

for (const eventName of ITEM_HINT_EVENTS) {
  subscribeToEvent<ItemEvent>(eventName, async (data) => {
    if (!data?.workspaceId) return;
    const hint = {
      type: "ITEMS_CHANGED",
      workspaceId: data.workspaceId,
      ...(data.itemId ? { itemId: data.itemId } : {}),
    };
    for (const userId of await itemReaderIds(data.workspaceId)) {
      broadcastToUser(userId, hint);
    }
  });
}
