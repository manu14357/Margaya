import { and, eq, inArray, ne } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import {
  favoriteTable,
  pageTable,
  recentVisitTable,
} from "../../database/schema";
import { publishEvent } from "../../events";
import {
  canvasIdsOfPages,
  revokePageCanvasLinks,
} from "../../page-canvas/visibility";
import {
  childrenMap,
  isPageOwner,
  PAGE_MESSAGES,
  type PageCaller,
  subtreeIds,
} from "../rules";
import type { PageAccess } from "../types";
import {
  getPageResponse,
  loadVisiblePage,
  pageEventPayload,
  projectParentMap,
} from "./shared";

/**
 * Pages that just turned private, and their canvases, leave everyone else's
 * favorites and recent visits (the entity resolvers hide them too; this is
 * defense in depth).
 */
export async function removeOtherUsersReferences(
  pageIds: string[],
  ownerId: string,
) {
  if (pageIds.length === 0) return;
  const canvasIds = await canvasIdsOfPages(db, pageIds);
  const targets = [
    { type: "page", ids: pageIds },
    { type: "whiteboard", ids: canvasIds },
  ] as const;
  for (const { type, ids } of targets) {
    if (ids.length === 0) continue;
    await db
      .delete(favoriteTable)
      .where(
        and(
          eq(favoriteTable.entityType, type),
          inArray(favoriteTable.entityId, ids),
          ne(favoriteTable.userId, ownerId),
        ),
      );
    await db
      .delete(recentVisitTable)
      .where(
        and(
          eq(recentVisitTable.entityType, type),
          inArray(recentVisitTable.entityId, ids),
          ne(recentVisitTable.userId, ownerId),
        ),
      );
  }
}

/** Tells everyone a page's canvas lost its public link (revokePageCanvasLinks). */
export async function publishCanvasLinksRevoked(
  boards: Awaited<ReturnType<typeof revokePageCanvasLinks>>,
  userId: string,
) {
  for (const board of boards) {
    await publishEvent("whiteboard.updated", {
      whiteboardId: board.id,
      projectId: board.projectId,
      workspaceId: board.workspaceId,
      userId,
      change: "unpublished",
      title: board.title,
    });
  }
}

/**
 * Makes a page private (with every descendant, all of which must be the
 * owner's: T6) or public (only this page, never under a private parent:
 * T5). Owner only; not while archived.
 */
async function updatePageAccess({
  pageId,
  access,
  caller,
}: {
  pageId: string;
  access: PageAccess;
  caller: PageCaller;
}) {
  const result = await db.transaction(async (tx) => {
    const page = await loadVisiblePage(tx, pageId, caller, { forUpdate: true });
    if (!isPageOwner(page, caller) || !caller.canUpdate) {
      throw new HTTPException(403, { message: PAGE_MESSAGES.ownerOnlyAccess });
    }
    if (page.archivedAt !== null) {
      throw new HTTPException(409, { message: PAGE_MESSAGES.archived });
    }
    if (page.access === access) {
      return { page, affected: [] as string[], revokedBoards: [] };
    }

    if (access === "public") {
      if (page.parentId) {
        const [parent] = await tx
          .select({ access: pageTable.access })
          .from(pageTable)
          .where(eq(pageTable.id, page.parentId));
        if (parent?.access === "private") {
          throw new HTTPException(409, {
            message: PAGE_MESSAGES.parentPrivate,
          });
        }
      }
      await tx
        .update(pageTable)
        .set({ access })
        .where(eq(pageTable.id, page.id));
      return { page, affected: [page.id], revokedBoards: [] };
    }

    const parentOf = page.projectId
      ? await projectParentMap(tx, page.projectId)
      : new Map([[page.id, page.parentId]]);
    const subtree = subtreeIds(page.id, childrenMap(parentOf));
    const rows = await tx
      .select({
        id: pageTable.id,
        ownerId: pageTable.ownerId,
        access: pageTable.access,
      })
      .from(pageTable)
      .where(inArray(pageTable.id, subtree));
    if (rows.some((row) => row.ownerId !== caller.userId)) {
      throw new HTTPException(409, {
        message: PAGE_MESSAGES.foreignDescendants,
      });
    }
    const affected = rows
      .filter((row) => row.access !== "private")
      .map((row) => row.id);
    // A private page can't stay on a public link: the links are revoked.
    await tx
      .update(pageTable)
      .set({
        access: "private",
        publicToken: null,
        publishedAt: null,
        publishedById: null,
      })
      .where(inArray(pageTable.id, affected));
    // So are their canvases' links (page-canvas/).
    const revokedBoards = await revokePageCanvasLinks(tx, affected);
    return { page, affected, revokedBoards };
  });
  await publishCanvasLinksRevoked(result.revokedBoards, caller.userId);

  if (result.affected.length > 0) {
    if (access === "private") {
      await removeOtherUsersReferences(result.affected, caller.userId);
    }
    await publishEvent("page.access_changed", {
      ...pageEventPayload(result.page, caller.userId),
      access,
      affectedPageIds: result.affected,
    });
  }
  return getPageResponse(pageId, caller);
}

export default updatePageAccess;
