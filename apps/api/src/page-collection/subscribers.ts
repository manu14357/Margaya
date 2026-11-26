import { eq } from "drizzle-orm";
import db from "../database";
import { pageCollectionTable } from "../database/schema";
import { subscribeToEvent } from "../events";
import { HintThrottle } from "../ws/hint-throttle";
import { broadcastToUser } from "../ws/index";

// Collection hints on the user socket (ids only). A collection change
// reaches its owner's tabs and devices. A page change can add a page to, or
// drop it from, anyone's collection in the workspace, so the owners of
// collections there refetch; the hint names no page or project, and each
// refetch returns only what that person may see.

type Hint = { type: "PAGE_COLLECTIONS_UPDATED"; workspaceId: string };

const hint = (workspaceId: string): Hint => ({
  type: "PAGE_COLLECTIONS_UPDATED",
  workspaceId,
});

/** People who keep at least one collection in the workspace. */
async function collectionOwners(workspaceId: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ ownerId: pageCollectionTable.ownerId })
    .from(pageCollectionTable)
    .where(eq(pageCollectionTable.workspaceId, workspaceId));
  return rows.map((row) => row.ownerId);
}

export async function hintCollectionOwners(workspaceId: string) {
  for (const userId of await collectionOwners(workspaceId)) {
    broadcastToUser(userId, hint(workspaceId));
  }
}

subscribeToEvent<{ workspaceId?: string; userId?: string }>(
  "page_collection.changed",
  async ({ workspaceId, userId }) => {
    if (!workspaceId || !userId) return;
    broadcastToUser(userId, hint(workspaceId));
  },
);

// Tag changes rename what collections show and can empty a rule.
subscribeToEvent<{ workspaceId?: string }>(
  "page_tag.changed",
  async ({ workspaceId }) => {
    if (workspaceId) await hintCollectionOwners(workspaceId);
  },
);

const PAGE_EVENTS = [
  "page.created",
  "page.updated",
  "page.access_changed",
  "page.archived",
  "page.unarchived",
  "page.moved",
  "page.deleted",
  "page.restored",
  "page.purged",
  "page.version_restored",
];

for (const eventName of PAGE_EVENTS) {
  subscribeToEvent<{ workspaceId?: string }>(eventName, async (data) => {
    if (data.workspaceId) await hintCollectionOwners(data.workspaceId);
  });
}

// Content saves arrive every few seconds while people type and only move
// the "updated within" rule and the order: at most one hint per workspace
// per minute.
const contentHints = new HintThrottle<string>(60_000, (workspaceId) => {
  void hintCollectionOwners(workspaceId).catch((error) =>
    console.error("Failed to send collection hints:", error),
  );
});

subscribeToEvent<{ workspaceId?: string }>(
  "page.content_updated",
  async ({ workspaceId }) => {
    if (workspaceId) contentHints.push(workspaceId, workspaceId);
  },
);
