import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { whiteboardTable } from "../database/schema";
import { usersWhoCanSeeCanvas } from "../page-canvas/visibility";
import {
  WHITEBOARD_MESSAGES,
  type WhiteboardCaller,
} from "../whiteboard/rules";
import { whiteboardEventPayload } from "../whiteboard/shared";
import type { ThreadTarget } from "./store";

/**
 * A live board as a thread target. Comments need whiteboard:update on a
 * board that isn't archived (locked is fine); whiteboard:delete moderates.
 */
export async function whiteboardThreadTarget(
  whiteboardId: string,
  caller: WhiteboardCaller,
): Promise<ThreadTarget> {
  const [board] = await db
    .select({
      id: whiteboardTable.id,
      workspaceId: whiteboardTable.workspaceId,
      projectId: whiteboardTable.projectId,
      archivedAt: whiteboardTable.archivedAt,
      deletedAt: whiteboardTable.deletedAt,
    })
    .from(whiteboardTable)
    .where(eq(whiteboardTable.id, whiteboardId))
    .limit(1);
  if (!board || board.deletedAt || !caller.canRead) {
    throw new HTTPException(404, { message: WHITEBOARD_MESSAGES.notFound });
  }
  const canComment = caller.canUpdate && board.archivedAt === null;
  return {
    type: "whiteboard",
    id: board.id,
    workspaceId: board.workspaceId,
    caller: {
      userId: caller.userId,
      canComment,
      canUpdate: caller.canUpdate,
      isManager: caller.isManager,
      blocked: canComment ? null : caller.canUpdate ? "archived" : "forbidden",
    },
    eventPayload: whiteboardEventPayload(board, caller.userId),
    // A private page's canvas: only who can see the page may be mentioned.
    visibleTo: (userIds) => usersWhoCanSeeCanvas(board.id, userIds),
  };
}
