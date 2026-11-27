import { eq, inArray } from "drizzle-orm";
import db from "../../database";
import { pageTable, whiteboardTable } from "../../database/schema";
import { subscribeToEvent } from "../../events";
import {
  closeWhiteboardRooms,
  loadedWhiteboardRoom,
  refreshWhiteboardRooms,
  whiteboardRoomIdsOfProject,
} from "./rooms";

// Events that change who may write a board reach its rooms here. Title and
// icon edits are not followed: they are not in the doc. Role edits are
// picked up by the rooms' periodic revalidation, as on page rooms.

type BoardEvent = { whiteboardId?: string; change?: string };

const WRITE_STATE_CHANGES = new Set([
  "locked",
  "unlocked",
  "archived",
  "unarchived",
]);

subscribeToEvent<BoardEvent>(
  "whiteboard.updated",
  async ({ whiteboardId, change }) => {
    if (whiteboardId && change && WRITE_STATE_CHANGES.has(change)) {
      await refreshWhiteboardRooms([whiteboardId]);
    }
  },
);

// A restored version reached the doc as a server change; sockets on this
// instance also get the notice, so others can say who restored it. Rooms on
// other instances get the content without the notice.
subscribeToEvent<{
  whiteboardId?: string;
  versionId?: string;
  userId?: string;
}>(
  "whiteboard.version_restored",
  async ({ whiteboardId, versionId, userId }) => {
    if (!whiteboardId || !versionId || !userId) return;
    loadedWhiteboardRoom(whiteboardId)?.broadcastControl({
      kind: "restored",
      versionId,
      actorId: userId,
    });
  },
);

// The delete route closes rooms before it deletes; this catches a socket
// that reconnected in between.
subscribeToEvent<BoardEvent>("whiteboard.deleted", async ({ whiteboardId }) => {
  if (whiteboardId) closeWhiteboardRooms([whiteboardId]);
});

async function projectBoardIds(projectId: string) {
  const rows = await db
    .select({ id: whiteboardTable.id })
    .from(whiteboardTable)
    .where(eq(whiteboardTable.projectId, projectId));
  return [
    ...rows.map((row) => row.id),
    ...whiteboardRoomIdsOfProject(projectId),
  ];
}

subscribeToEvent<{ projectId?: string; disabled?: string[] }>(
  "project.features_updated",
  async ({ projectId, disabled }) => {
    if (!projectId || !disabled?.includes("whiteboards")) return;
    await refreshWhiteboardRooms(await projectBoardIds(projectId));
  },
);

// A project in the trash takes its boards with it.
subscribeToEvent<{ projectId?: string }>(
  "project.deleted",
  async ({ projectId }) => {
    if (projectId) {
      await refreshWhiteboardRooms(await projectBoardIds(projectId));
    }
  },
);

subscribeToEvent<{ workspaceId?: string; accessEnded?: boolean }>(
  "workspace.members_changed",
  async ({ workspaceId, accessEnded }) => {
    if (!workspaceId || !accessEnded) return;
    const rows = await db
      .select({ id: whiteboardTable.id })
      .from(whiteboardTable)
      .where(eq(whiteboardTable.workspaceId, workspaceId));
    await refreshWhiteboardRooms(rows.map((row) => row.id));
  },
);

// Restricted projects: someone lost access (removed, or the project was
// restricted). Every room of the project re-checks its connections.
subscribeToEvent<{ projectId?: string; action?: string; visibility?: string }>(
  "project.access_changed",
  async ({ projectId, action, visibility }) => {
    if (!projectId) return;
    const lostAccess =
      action === "member_removed" ||
      action === "member_role_changed" ||
      (action === "visibility" && visibility === "restricted");
    if (lostAccess) {
      await refreshWhiteboardRooms(await projectBoardIds(projectId));
    }
  },
);

// A page's canvas follows its page (page-canvas/): once the page turns
// private, moves to another project or goes to the trash, the canvas's open
// sockets re-check, so people who can't see the page any more are closed.
// A purged page's canvas closes in hardDeletePage.
async function canvasIdsOf(pageIds: readonly string[]) {
  if (pageIds.length === 0) return [];
  const rows = await db
    .select({ id: pageTable.canvasWhiteboardId })
    .from(pageTable)
    .where(inArray(pageTable.id, [...pageIds]));
  return rows.flatMap((row) => (row.id ? [row.id] : []));
}

type PageTreeEvent = {
  pageId?: string;
  affectedPageIds?: string[];
  pageIds?: string[];
};

for (const eventName of ["page.access_changed", "page.moved", "page.deleted"]) {
  subscribeToEvent<PageTreeEvent>(
    eventName,
    async ({ pageId, affectedPageIds, pageIds }) => {
      const ids = affectedPageIds ?? pageIds ?? (pageId ? [pageId] : []);
      const canvases = await canvasIdsOf(ids.slice(0, 5000));
      if (canvases.length > 0) await refreshWhiteboardRooms(canvases);
    },
  );
}
