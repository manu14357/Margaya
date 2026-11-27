import { and, eq, isNull, sql } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import * as Y from "yjs";
import db from "../database";
import {
  pageTable,
  pageViewPreferenceTable,
  whiteboardTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { loadVisiblePage, pageCallerOf } from "../page/controllers/shared";
import {
  canSeePage,
  isEditableState,
  isPageOwner,
  type PageCaller,
} from "../page/rules";
import { isProjectFeatureEnabled } from "../project/features";
import { hardDeleteWhiteboard } from "../trash/whiteboard-trash";
import { workspacePermissionChecker } from "../utils/require-workspace-permission";
import {
  createElement,
  DEFAULT_BOARD_SETTINGS,
  encodeBoardState,
  sanitizeElements,
} from "../whiteboard/board";
import { boardRoomHooks } from "../whiteboard/content";
import { assertProjectRoom } from "../whiteboard/controllers/create-whiteboard";
import { projectionsOf } from "../whiteboard/persistence";
import { isSingleEmoji } from "../whiteboard/rules";
import { whiteboardEventPayload } from "../whiteboard/shared";
import { isWorkspacePendingDeletion } from "../workspace-deletion/lock";

// A page's canvas: a whiteboard linked one-to-one from the page
// (page.canvas_whiteboard_id), created the first time someone opens the page
// as a canvas. The page and the board keep their own Yjs documents; the
// board holds a page element shown as a "note", which draws the page's live
// content. The board is a normal board for permissions, history, search and
// export, but it is the page's: board lists leave it out, the board screen
// points back to the page, and a private page's canvas is as private as the
// page (404 to everyone who can't see the page).

export type PageViewMode = "page" | "canvas";

/** A new page note's size and place: about a page column, at the origin. */
const NOTE_BOX = { x: 0, y: 0, width: 680, height: 880 } as const;

export const PAGE_CANVAS_MESSAGES = {
  cannotCreate:
    "Opening this page as a canvas needs whiteboard:create and the right to edit the page",
  whiteboardsOff: "Whiteboards are turned off for this project",
} as const;

type LinkedBoard = { id: string; archivedAt: Date | null };

/** The page's live canvas board (not in the trash), or null. */
async function liveCanvasOf(
  reader: Pick<typeof db, "select">,
  boardId: string | null,
): Promise<LinkedBoard | null> {
  if (!boardId) return null;
  const [board] = await reader
    .select({ id: whiteboardTable.id, archivedAt: whiteboardTable.archivedAt })
    .from(whiteboardTable)
    .where(
      and(eq(whiteboardTable.id, boardId), isNull(whiteboardTable.deletedAt)),
    )
    .limit(1);
  return board ?? null;
}

type CanvasRights = {
  page: PageCaller;
  canReadBoards: boolean;
  canCreateBoards: boolean;
};

async function rightsOf(c: Context): Promise<CanvasRights> {
  const workspaceId = c.get("workspaceId") as string | undefined;
  const [page, can, locked] = await Promise.all([
    pageCallerOf(c),
    workspacePermissionChecker(c),
    workspaceId ? isWorkspacePendingDeletion(workspaceId) : false,
  ]);
  return {
    page,
    canReadBoards: can({ whiteboard: ["read"] }),
    canCreateBoards: !locked && can({ whiteboard: ["create"] }),
  };
}

function canEditPage(
  page: Parameters<typeof canSeePage>[0] &
    Parameters<typeof isEditableState>[0] &
    Parameters<typeof isPageOwner>[0],
  caller: PageCaller,
) {
  return (
    canSeePage(page, caller) &&
    caller.canUpdate &&
    isEditableState(page) &&
    (page.access === "public" || isPageOwner(page, caller))
  );
}

async function modeOf(pageId: string, userId: string): Promise<PageViewMode> {
  const [row] = await db
    .select({ mode: pageViewPreferenceTable.mode })
    .from(pageViewPreferenceTable)
    .where(
      and(
        eq(pageViewPreferenceTable.pageId, pageId),
        eq(pageViewPreferenceTable.userId, userId),
      ),
    )
    .limit(1);
  return row?.mode === "canvas" ? "canvas" : "page";
}

/** What the page screen needs to offer and open the canvas. */
export async function getPageCanvas(c: Context, pageId: string) {
  const rights = await rightsOf(c);
  const page = await loadVisiblePage(db, pageId, rights.page);
  const featureOn = page.projectId
    ? (await isProjectFeatureEnabled(page.projectId, "whiteboards")) === true
    : false;
  const board = await liveCanvasOf(db, page.canvasWhiteboardId);
  const available = featureOn && rights.canReadBoards;
  return {
    pageId: page.id,
    whiteboardId: available ? (board?.id ?? null) : null,
    mode: await modeOf(page.id, rights.page.userId),
    available,
    canCreate:
      available &&
      !board &&
      rights.canCreateBoards &&
      canEditPage(page, rights.page),
  };
}

function iconOf(page: { logoKind: string | null; logoValue: string | null }) {
  return page.logoKind === "emoji" &&
    page.logoValue &&
    isSingleEmoji(page.logoValue)
    ? page.logoValue
    : null;
}

/**
 * The page's canvas, created with a page note on first use. Concurrent
 * first opens serialize on the page row, so a page never gets two boards.
 */
export async function ensurePageCanvas(c: Context, pageId: string) {
  const rights = await rightsOf(c);
  const page = await loadVisiblePage(db, pageId, rights.page);
  if (!page.projectId) {
    throw new HTTPException(404, { message: "Page not found" });
  }
  const projectId = page.projectId;
  if ((await isProjectFeatureEnabled(projectId, "whiteboards")) !== true) {
    throw new HTTPException(403, {
      message: PAGE_CANVAS_MESSAGES.whiteboardsOff,
    });
  }
  if (!rights.canReadBoards) {
    throw new HTTPException(403, { message: "Insufficient permissions" });
  }
  const existing = await liveCanvasOf(db, page.canvasWhiteboardId);
  if (existing) return { whiteboardId: existing.id, created: false };
  if (!rights.canCreateBoards || !canEditPage(page, rights.page)) {
    throw new HTTPException(403, {
      message: PAGE_CANVAS_MESSAGES.cannotCreate,
    });
  }

  const note = createElement("page", {
    pageId: page.id,
    display: "note",
    ...NOTE_BOX,
  });
  const elements = sanitizeElements([note]);
  const doc = new Y.Doc();
  Y.applyUpdate(doc, encodeBoardState(elements, DEFAULT_BOARD_SETTINGS));
  const projections = projectionsOf(doc);
  doc.destroy();

  const result = await db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(pageTable)
      .where(eq(pageTable.id, page.id))
      .limit(1)
      .for("update");
    if (!current || current.deletedAt) {
      throw new HTTPException(404, { message: "Page not found" });
    }
    const linked = await liveCanvasOf(tx, current.canvasWhiteboardId);
    if (linked) return { board: null, whiteboardId: linked.id };
    await assertProjectRoom(tx, projectId);
    const [board] = await tx
      .insert(whiteboardTable)
      .values({
        workspaceId: current.workspaceId,
        projectId,
        title: current.title,
        icon: iconOf(current),
        contentYjs: Buffer.from(projections.state),
        contentText: projections.contentText,
        elementCount: projections.elementCount,
        createdById: rights.page.userId,
        updatedById: rights.page.userId,
      })
      .returning();
    if (!board) throw new Error("Whiteboard insert returned no row");
    await tx
      .update(pageTable)
      .set({ canvasWhiteboardId: board.id })
      .where(eq(pageTable.id, current.id));
    return { board, whiteboardId: board.id };
  });

  if (!result.board)
    return { whiteboardId: result.whiteboardId, created: false };
  await publishEvent("whiteboard.created", {
    ...whiteboardEventPayload(result.board, rights.page.userId),
    title: result.board.title,
  });
  // Others on the page learn it has a canvas now (an id-only page hint).
  await publishEvent("page.canvas_linked", {
    pageId: page.id,
    projectId,
    workspaceId: page.workspaceId,
    whiteboardId: result.board.id,
    userId: rights.page.userId,
  });
  return { whiteboardId: result.board.id, created: true };
}

/** Remembers how the caller views the page. */
export async function setPageViewMode(
  c: Context,
  pageId: string,
  mode: PageViewMode,
) {
  const caller = await pageCallerOf(c);
  await loadVisiblePage(db, pageId, caller);
  await db
    .insert(pageViewPreferenceTable)
    .values({ pageId, userId: caller.userId, mode, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: [pageViewPreferenceTable.pageId, pageViewPreferenceTable.userId],
      set: { mode, updatedAt: new Date() },
    });
  return { mode };
}

// ---------------------------------------------------------------------------
// Page lifecycle.

/**
 * Puts a page's canvas in the trash, off any public link, in the transaction
 * that deletes the page for good: once the page row (the canvas's privacy)
 * is gone, the board must not be live (trash/page-trash.ts).
 */
export async function trashPageCanvas(
  tx: Pick<typeof db, "update">,
  whiteboardId: string | null,
  userId: string | null,
) {
  if (!whiteboardId) return;
  await tx
    .update(whiteboardTable)
    .set({
      deletedAt: sql`coalesce(${whiteboardTable.deletedAt}, now())`,
      deletedById: sql`coalesce(${whiteboardTable.deletedById}, ${userId})`,
      publicToken: null,
      publishedAt: null,
      publishedById: null,
    })
    .where(eq(whiteboardTable.id, whiteboardId));
}

/**
 * Deletes a page's canvas for good, with the page (trash/page-trash.ts),
 * after trashPageCanvas. Best effort: a failure leaves the board in the
 * trash, where the retention job deletes it.
 */
export async function purgePageCanvas(
  whiteboardId: string | null,
  userId: string | null,
  options: { privateCanvas?: boolean } = {},
) {
  if (!whiteboardId) return;
  boardRoomHooks().closeRooms([whiteboardId]);
  const [board] = await db
    .update(whiteboardTable)
    .set({
      deletedAt: sql`coalesce(${whiteboardTable.deletedAt}, now())`,
      deletedById: userId,
      publicToken: null,
      publishedAt: null,
      publishedById: null,
    })
    .where(eq(whiteboardTable.id, whiteboardId))
    .returning();
  if (board) await hardDeleteWhiteboard(board, userId, options);
}
