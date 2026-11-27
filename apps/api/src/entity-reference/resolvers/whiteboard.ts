import { and, eq, inArray, or, type SQL, sql } from "drizzle-orm";
import db from "../../database";
import {
  pageTable,
  projectTable,
  whiteboardTable,
} from "../../database/schema";
import { type EntityResolver, type EntitySummary, trashedFlag } from "../types";

// Whiteboards of the workspace. Every board is visible to whoever can see
// its project (restricted projects are filtered by the registry), except a
// page's canvas, which is as private as its page (as in resolvers/page.ts:
// someone else's private page's canvas never resolves, and reads as
// deleted), and in the trash with it. The Whiteboards feature gate applies
// through `feature`.
export const resolveWhiteboards: EntityResolver = async (
  { workspaceId, userId },
  ids,
) => {
  const rows = await db
    .select({
      id: whiteboardTable.id,
      title: whiteboardTable.title,
      icon: whiteboardTable.icon,
      archivedAt: whiteboardTable.archivedAt,
      deletedAt: whiteboardTable.deletedAt,
      projectId: whiteboardTable.projectId,
      projectName: projectTable.name,
      projectArchivedAt: projectTable.archivedAt,
      projectDeletedAt: projectTable.deletedAt,
      pageDeletedAt: pageTable.deletedAt,
    })
    .from(whiteboardTable)
    .innerJoin(
      projectTable,
      and(
        eq(projectTable.id, whiteboardTable.projectId),
        eq(projectTable.workspaceId, whiteboardTable.workspaceId),
      ),
    )
    .leftJoin(pageTable, eq(pageTable.canvasWhiteboardId, whiteboardTable.id))
    .where(
      and(
        eq(whiteboardTable.workspaceId, workspaceId),
        inArray(whiteboardTable.id, ids),
        or(
          sql`${pageTable.id} is null`,
          eq(pageTable.access, "public"),
          eq(pageTable.ownerId, userId),
        ),
      ) as SQL,
    );

  return new Map(
    rows.map((board): [string, EntitySummary] => [
      board.id,
      {
        type: "whiteboard",
        id: board.id,
        name: board.title || "Untitled",
        key: null,
        icon: board.icon,
        projectId: board.projectId,
        projectName: board.projectName,
        isArchived:
          board.archivedAt !== null || board.projectArchivedAt !== null,
        ...trashedFlag(
          board.deletedAt,
          board.projectDeletedAt,
          board.pageDeletedAt,
        ),
        feature: "whiteboards",
        details: null,
      },
    ]),
  );
};
