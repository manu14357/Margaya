import { eq } from "drizzle-orm";
import { threadParticipantIds } from "../comment-thread/store";
import db from "../database";
import { userTable, whiteboardTable } from "../database/schema";
import { subscribeToEvent } from "../events";
import { usersWhoCanSeeCanvas } from "../page-canvas/visibility";
import createNotification from "./controllers/create-notification";

// Whiteboard comment notifications (C3). Boards have no watchers: a new
// comment reaches the people in its thread (who started it and everyone who
// replied) and, for a new thread, the board's creator. People mentioned get
// whiteboard_mention instead. A private page's canvas reaches only who can
// see the page; createNotification checks again that each one is a member
// who can still see the board.

type CommentEvent = {
  whiteboardId?: string;
  userId?: string | null;
  threadId?: string;
  commentId?: string;
  isReply?: boolean;
  commentPreview?: string;
  newlyMentionedUserIds?: string[];
};

async function loadBoard(whiteboardId: string) {
  const [board] = await db
    .select({
      id: whiteboardTable.id,
      title: whiteboardTable.title,
      createdById: whiteboardTable.createdById,
      projectId: whiteboardTable.projectId,
      workspaceId: whiteboardTable.workspaceId,
    })
    .from(whiteboardTable)
    .where(eq(whiteboardTable.id, whiteboardId))
    .limit(1);
  return board ?? null;
}

async function actorName(userId: string | null | undefined) {
  if (!userId) return "Someone";
  const [actor] = await db
    .select({ name: userTable.name })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .limit(1);
  return actor?.name ?? "Someone";
}

async function notifyMentions(
  board: NonNullable<Awaited<ReturnType<typeof loadBoard>>>,
  event: CommentEvent,
  recipients: string[],
) {
  if (recipients.length === 0) return;
  const mentionerName = await actorName(event.userId);
  for (const recipient of recipients) {
    await createNotification({
      userId: recipient,
      type: "whiteboard_mention",
      resourceType: "whiteboard",
      resourceId: board.id,
      actorId: event.userId ?? null,
      eventData: {
        whiteboardTitle: board.title || "Untitled",
        mentionerName,
        threadId: event.threadId,
        commentId: event.commentId,
        projectId: board.projectId,
        workspaceId: board.workspaceId,
      },
    });
  }
}

function mentionRecipients(whiteboardId: string, event: CommentEvent) {
  return usersWhoCanSeeCanvas(
    whiteboardId,
    (event.newlyMentionedUserIds ?? []).filter(
      (id) => id && id !== event.userId,
    ),
  );
}

subscribeToEvent<CommentEvent>("whiteboard.comment_created", async (event) => {
  const board = event.whiteboardId ? await loadBoard(event.whiteboardId) : null;
  if (!board || !event.threadId) return;
  const mentioned = await mentionRecipients(board.id, event);
  await notifyMentions(board, event, mentioned);

  const skip = new Set([event.userId, ...mentioned]);
  const audience = new Set(await threadParticipantIds(event.threadId));
  if (!event.isReply && board.createdById) audience.add(board.createdById);
  const recipients = await usersWhoCanSeeCanvas(
    board.id,
    [...audience].filter((id) => !skip.has(id)),
  );
  if (recipients.length === 0) return;

  const commenterName = await actorName(event.userId);
  for (const recipient of recipients) {
    await createNotification({
      userId: recipient,
      type: "whiteboard_comment",
      resourceType: "whiteboard",
      resourceId: board.id,
      actorId: event.userId ?? null,
      eventData: {
        whiteboardTitle: board.title || "Untitled",
        commenterName,
        threadId: event.threadId,
        commentId: event.commentId,
        commentPreview: event.commentPreview,
        projectId: board.projectId,
        workspaceId: board.workspaceId,
      },
    });
  }
});

subscribeToEvent<CommentEvent>("whiteboard.comment_updated", async (event) => {
  const board = event.whiteboardId ? await loadBoard(event.whiteboardId) : null;
  if (!board) return;
  await notifyMentions(board, event, await mentionRecipients(board.id, event));
});
