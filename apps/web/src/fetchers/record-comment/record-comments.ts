import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Plain-text comments on app records.

const comments = () =>
  client.workspace[":workspaceId"].records[":recordType"][":recordId"].comments;

export type RecordRef = {
  workspaceId: string;
  recordType: string;
  recordId: string;
};

export type RecordCommentList = InferResponseType<
  ReturnType<typeof comments>["$get"],
  200
>;
export type RecordComment = RecordCommentList["comments"][number];

async function ok(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function listRecordComments(ref: RecordRef) {
  const response = await comments().$get({ param: ref });
  await ok(response);
  return (await response.json()) as RecordCommentList;
}

export async function addRecordComment(ref: RecordRef, content: string) {
  const response = await comments().$post({ param: ref, json: { content } });
  await ok(response);
  return (await response.json()) as RecordComment;
}

export async function editRecordComment(
  ref: RecordRef,
  commentId: string,
  content: string,
) {
  const response = await comments()[":commentId"].$patch({
    param: { ...ref, commentId },
    json: { content },
  });
  await ok(response);
  return (await response.json()) as RecordComment;
}

export async function deleteRecordComment(ref: RecordRef, commentId: string) {
  const response = await comments()[":commentId"].$delete({
    param: { ...ref, commentId },
  });
  await ok(response);
  return response.json();
}
