import type { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";

export type CommentThreadList = InferResponseType<
  (typeof client)["page"][":id"]["threads"]["$get"],
  200
>;

export type CommentThread = CommentThreadList["threads"][number];

export type ThreadComment = CommentThread["comments"][number];

export type CommentAnchorKind = CommentThread["anchorKind"];

/** What a thread hangs off: a page or a whiteboard. */
export type CommentTarget = { type: "page" | "whiteboard"; id: string };

/** The anchor a new thread is started with (the API's anchor body). */
export type NewThreadAnchor = {
  kind: CommentAnchorKind;
  start?: string;
  end?: string;
  elementId?: string;
  x?: number;
  y?: number;
  quote?: string;
};

export type ThreadFilter = "open" | "resolved" | "mine" | "all";
