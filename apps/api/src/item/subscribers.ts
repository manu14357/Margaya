import { eq } from "drizzle-orm";
import db from "../database";
import { workspaceUserTable } from "../database/schema";
import { subscribeToEvent } from "../events";
import {
  builtInRoleStatements,
  customRoleStatements,
} from "../utils/require-workspace-permission";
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
export async function itemReaderIds(workspaceId: string): Promise<string[]> {
  const members = await db
    .select({
      userId: workspaceUserTable.userId,
      role: workspaceUserTable.role,
    })
    .from(workspaceUserTable)
    .where(eq(workspaceUserTable.workspaceId, workspaceId));
  const byRole = new Map<string, boolean>();
  const readers: string[] = [];
  for (const member of members) {
    const role = member.role ?? "";
    let allowed = byRole.get(role);
    if (allowed === undefined) {
      const statements =
        (await customRoleStatements(workspaceId, role)) ??
        builtInRoleStatements(role);
      allowed = Boolean(statements?.item?.includes("read"));
      byRole.set(role, allowed);
    }
    if (allowed) readers.push(member.userId);
  }
  return [...new Set(readers)];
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
