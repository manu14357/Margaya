import { and, eq, inArray, type SQL, type SQLWrapper, sql } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { pageTable, whiteboardTable } from "../database/schema";
import { pageCallerOf } from "../page/controllers/shared";
import { canSeePage } from "../page/rules";
import { WHITEBOARD_MESSAGES } from "../whiteboard/rules";

// The board side of a page's canvas (canvas.ts): who may see a canvas, and
// the conditions lists and search use to leave canvases out. Kept apart
// from canvas.ts so the whiteboard middleware can import it without the
// board-creating code.

/** The page whose canvas the board is, or null for a normal board. */
export async function canvasPageOf(whiteboardId: string) {
  const [page] = await db
    .select({
      id: pageTable.id,
      access: pageTable.access,
      ownerId: pageTable.ownerId,
      projectId: pageTable.projectId,
      deletedAt: pageTable.deletedAt,
    })
    .from(pageTable)
    .where(eq(pageTable.canvasWhiteboardId, whiteboardId))
    .limit(1);
  return page ?? null;
}

/**
 * Whether the caller of `c` may see the board as far as its page goes: a
 * normal board or a public page's canvas always, a private page's canvas
 * only when they can see the page, and no one a canvas whose page is in the
 * trash. `workspaceId` must be set on `c`.
 */
export async function canSeeCanvasBoard(
  c: Context,
  whiteboardId: string,
): Promise<boolean> {
  const page = await canvasPageOf(whiteboardId);
  if (!page) return true;
  if (page.deletedAt) return false;
  if (page.access === "public") return true;
  return canSeePage(page, await pageCallerOf(c));
}

/** 404 (like any hidden board) for a private page's canvas. */
export async function assertCanvasBoardVisible(
  c: Context,
  whiteboardId: string,
) {
  if (!(await canSeeCanvasBoard(c, whiteboardId))) {
    throw new HTTPException(404, { message: WHITEBOARD_MESSAGES.notFound });
  }
}

/** Board lists: leave out every page's canvas (it shows on its page). */
export function notPageCanvas(boardId = whiteboardTable.id): SQL {
  return sql`not exists (select 1 from ${pageTable} where ${pageTable.canvasWhiteboardId} = ${boardId})`;
}

/** Search: leave out canvases of private pages (the page itself is found). */
export function notPrivatePageCanvas(boardId = whiteboardTable.id): SQL {
  return sql`not exists (select 1 from ${pageTable} where ${pageTable.canvasWhiteboardId} = ${boardId} and ${pageTable.access} = 'private')`;
}

/** Who a SQL visibility condition is for. */
export type CanvasViewer = {
  userId: string | SQLWrapper;
  /** page:delete: may see ownerless private pages. Omitted, fails closed. */
  isManager?: boolean;
  /** page:read. Without it no private page (so no private canvas) shows. */
  canReadPages?: boolean;
};

/**
 * SQL: the board isn't a canvas hidden from `viewer` (canSeeCanvasBoard as
 * a condition). Hidden: the canvas of a page in the trash, and of a private
 * page `viewer` doesn't own (an ownerless one only for page managers).
 */
export function canvasVisibleSql(
  viewer: CanvasViewer,
  boardId: SQLWrapper = whiteboardTable.id,
): SQL {
  const otherOwner =
    viewer.canReadPages === false
      ? sql`true`
      : viewer.isManager
        ? sql`${pageTable.ownerId} is not null and ${pageTable.ownerId} <> ${viewer.userId}`
        : sql`${pageTable.ownerId} is distinct from ${viewer.userId}`;
  return sql`not exists (select 1 from ${pageTable} where ${pageTable.canvasWhiteboardId} = ${boardId} and (${pageTable.deletedAt} is not null or (${pageTable.access} = 'private' and (${otherOwner}))))`;
}

/**
 * Public links: a canvas shows only while its page is public and not in the
 * trash (a private page's canvas is never public).
 */
export function publicCanvasVisible(
  boardId: SQLWrapper = whiteboardTable.id,
): SQL {
  return sql`not exists (select 1 from ${pageTable} where ${pageTable.canvasWhiteboardId} = ${boardId} and (${pageTable.deletedAt} is not null or ${pageTable.access} = 'private'))`;
}

/**
 * Archive export: leave out what managers may never see, the canvases of
 * owned private pages (as the export leaves out those pages), and canvases
 * of pages in the trash (as it leaves out those pages).
 */
export function managerVisibleCanvas(
  boardId: SQLWrapper = whiteboardTable.id,
): SQL {
  return sql`not exists (select 1 from ${pageTable} where ${pageTable.canvasWhiteboardId} = ${boardId} and (${pageTable.deletedAt} is not null or (${pageTable.access} = 'private' and ${pageTable.ownerId} is not null)))`;
}

/** Of `userIds`, the people who may see the board as far as its page goes. */
export async function usersWhoCanSeeCanvas(
  whiteboardId: string,
  userIds: readonly string[],
): Promise<string[]> {
  const unique = [...new Set(userIds)].filter(Boolean);
  if (unique.length === 0) return [];
  const page = await canvasPageOf(whiteboardId);
  if (!page) return unique;
  if (page.deletedAt) return [];
  if (page.access === "public") return unique;
  // Fails closed for an ownerless private page.
  return unique.filter((id) => page.ownerId !== null && id === page.ownerId);
}

/** Ids among `boardIds` that are canvases of private pages. */
export async function privateCanvasIds(
  boardIds: readonly string[],
): Promise<Set<string>> {
  if (boardIds.length === 0) return new Set();
  const rows = await db
    .select({ id: pageTable.canvasWhiteboardId })
    .from(pageTable)
    .where(
      and(
        inArray(pageTable.canvasWhiteboardId, [...boardIds]),
        eq(pageTable.access, "private"),
      ),
    );
  return new Set(rows.flatMap((row) => (row.id ? [row.id] : [])));
}

type Reader = Pick<typeof db, "select">;
type Writer = Pick<typeof db, "select" | "update">;

/** The canvas boards of these pages. */
export async function canvasIdsOfPages(
  reader: Reader,
  pageIds: readonly string[],
): Promise<string[]> {
  if (pageIds.length === 0) return [];
  const rows = await reader
    .select({ id: pageTable.canvasWhiteboardId })
    .from(pageTable)
    .where(inArray(pageTable.id, [...pageIds]));
  return rows.flatMap((row) => (row.id ? [row.id] : []));
}

/**
 * Pages that just turned private take their canvases off public links (as
 * they lose their own). Run in the transaction that changes the access.
 * Returns the boards whose links were revoked.
 */
export async function revokePageCanvasLinks(
  tx: Writer,
  pageIds: readonly string[],
) {
  const boardIds = await canvasIdsOfPages(tx, pageIds);
  if (boardIds.length === 0) return [];
  return tx
    .update(whiteboardTable)
    .set({ publicToken: null, publishedAt: null, publishedById: null })
    .where(
      and(
        inArray(whiteboardTable.id, boardIds),
        sql`${whiteboardTable.publicToken} is not null`,
      ),
    )
    .returning({
      id: whiteboardTable.id,
      projectId: whiteboardTable.projectId,
      workspaceId: whiteboardTable.workspaceId,
      title: whiteboardTable.title,
    });
}
