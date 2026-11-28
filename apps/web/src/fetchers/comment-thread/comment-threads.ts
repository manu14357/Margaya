import { client } from "@margaya/libs";
import { HttpError } from "@/lib/http-error";
import type {
  CommentTarget,
  CommentThread,
  CommentThreadList,
  NewThreadAnchor,
} from "@/types/comment-thread";

// Comment threads on a page (/page/{id}/threads) or a whiteboard
// (/whiteboard/{id}/threads). Both routers have the same shape.

async function read<T>(response: {
  ok: boolean;
  status: number;
  text: () => Promise<string>;
  json: () => Promise<unknown>;
}): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

function threads(target: CommentTarget) {
  return target.type === "page"
    ? client.page[":id"].threads
    : client.whiteboard[":id"].threads;
}

export async function listCommentThreads(target: CommentTarget) {
  return read<CommentThreadList>(
    await threads(target).$get({ param: { id: target.id } }),
  );
}

export async function createCommentThread(
  target: CommentTarget,
  input: { content: string; anchor?: NewThreadAnchor },
) {
  return read<CommentThread>(
    await threads(target).$post({ param: { id: target.id }, json: input }),
  );
}

export async function setCommentThreadResolved(
  target: CommentTarget,
  threadId: string,
  resolved: boolean,
) {
  return read<CommentThread>(
    await threads(target)[":threadId"].$patch({
      param: { id: target.id, threadId },
      json: { resolved },
    }),
  );
}

export async function deleteCommentThread(
  target: CommentTarget,
  threadId: string,
) {
  return read<{ id: string }>(
    await threads(target)[":threadId"].$delete({
      param: { id: target.id, threadId },
    }),
  );
}

export async function replyToCommentThread(
  target: CommentTarget,
  threadId: string,
  content: string,
) {
  return read<CommentThread>(
    await threads(target)[":threadId"].comments.$post({
      param: { id: target.id, threadId },
      json: { content },
    }),
  );
}

export async function updateThreadComment(
  target: CommentTarget,
  threadId: string,
  commentId: string,
  content: string,
) {
  return read<CommentThread>(
    await threads(target)[":threadId"].comments[":commentId"].$put({
      param: { id: target.id, threadId, commentId },
      json: { content },
    }),
  );
}

export async function deleteThreadComment(
  target: CommentTarget,
  threadId: string,
  commentId: string,
) {
  return read<{ id: string; threadId: string }>(
    await threads(target)[":threadId"].comments[":commentId"].$delete({
      param: { id: target.id, threadId, commentId },
    }),
  );
}

export async function setThreadCommentReaction(
  target: CommentTarget,
  threadId: string,
  commentId: string,
  emoji: string,
  on: boolean,
) {
  const route =
    threads(target)[":threadId"].comments[":commentId"].reactions[":emoji"];
  const param = { id: target.id, threadId, commentId, emoji };
  return read<CommentThread>(
    on ? await route.$put({ param }) : await route.$delete({ param }),
  );
}
