import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { pageTable } from "../database/schema";
import {
  pageEventPayload,
  pageSummaryColumns,
} from "../page/controllers/shared";
import {
  canCommentOnPage,
  canSeePage,
  PAGE_MESSAGES,
  type PageCaller,
} from "../page/rules";
import { subscribeToPage } from "../page/watching";
import type { ThreadTarget } from "./store";

/**
 * A page the caller can see, as a thread target. Comments need page:update
 * on a page that isn't archived (locked is fine); page:delete moderates.
 * Commenting or being mentioned starts watching the page.
 */
export async function pageThreadTarget(
  pageId: string,
  caller: PageCaller,
): Promise<ThreadTarget> {
  const [page] = await db
    .select(pageSummaryColumns)
    .from(pageTable)
    .where(eq(pageTable.id, pageId))
    .limit(1);
  if (!page || page.deletedAt || !canSeePage(page, caller)) {
    throw new HTTPException(404, { message: PAGE_MESSAGES.notFound });
  }
  const canComment = canCommentOnPage(page, caller);
  return {
    type: "page",
    id: page.id,
    workspaceId: page.workspaceId,
    caller: {
      userId: caller.userId,
      canComment,
      canUpdate: caller.canUpdate,
      isManager: caller.isManager,
      blocked: canComment ? null : caller.canUpdate ? "archived" : "forbidden",
    },
    eventPayload: pageEventPayload(page, caller.userId),
    follow: (userIds, tx) => subscribeToPage(page.id, userIds, tx),
  };
}
