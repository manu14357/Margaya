import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { commentThreadQueryKeys } from "@/hooks/queries/comment-thread/comment-thread-query-keys";
import type { CommentThread } from "@/types/comment-thread";
import { threadAt } from "./comment-highlights";
import { handleCommentThreadHint } from "./comment-thread-realtime";
import { filterThreads, involves, openThreadCount } from "./filter-threads";

function thread(patch: Partial<CommentThread>): CommentThread {
  return {
    id: "t",
    targetType: "page",
    pageId: "p",
    whiteboardId: null,
    anchorKind: "page",
    anchor: null,
    quote: null,
    createdBy: { id: "u2", name: "Ben", image: null },
    resolvedAt: null,
    resolvedBy: null,
    createdAt: "",
    updatedAt: "",
    canDelete: false,
    comments: [],
    ...patch,
  } as CommentThread;
}

describe("filterThreads", () => {
  const open = thread({ id: "open" });
  const done = thread({ id: "done", resolvedAt: "2026-11-01T00:00:00Z" });
  const mentioned = thread({
    id: "mentioned",
    comments: [
      {
        id: "c",
        userId: "u2",
        content: 'Hi <margaya-mention id="u1" label="Ada"></margaya-mention>',
      } as CommentThread["comments"][number],
    ],
  });
  const all = [open, done, mentioned];

  it("splits open and resolved", () => {
    expect(filterThreads(all, "open", "u1").map((t) => t.id)).toEqual([
      "open",
      "mentioned",
    ]);
    expect(filterThreads(all, "resolved", "u1").map((t) => t.id)).toEqual([
      "done",
    ]);
    expect(filterThreads(all, "all", "u1")).toHaveLength(3);
    expect(openThreadCount(all)).toBe(2);
  });

  it("counts a mention as involvement, not another id's mention", () => {
    expect(involves(mentioned, "u1")).toBe(true);
    expect(involves(mentioned, "u11")).toBe(false);
    expect(filterThreads(all, "mine", "u1").map((t) => t.id)).toEqual([
      "mentioned",
    ]);
    expect(filterThreads(all, "mine", "u2")).toHaveLength(3);
    expect(filterThreads(all, "mine", null)).toEqual([]);
  });
});

describe("threadAt", () => {
  it("picks the shortest range under a position", () => {
    const ranges = new Map([
      ["wide", { from: 1, to: 40, block: false }],
      ["narrow", { from: 10, to: 14, block: false }],
    ]);
    expect(threadAt(ranges, 12)).toBe("narrow");
    expect(threadAt(ranges, 30)).toBe("wide");
    expect(threadAt(ranges, 50)).toBeNull();
  });
});

describe("handleCommentThreadHint", () => {
  it("refetches the page's or board's threads only", () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, "invalidateQueries");
    expect(
      handleCommentThreadHint(client, {
        type: "COMMENT_THREADS_CHANGED",
        pageId: "p1",
      }),
    ).toBe(true);
    expect(spy).toHaveBeenCalledWith({
      queryKey: commentThreadQueryKeys.list({ type: "page", id: "p1" }),
    });
    handleCommentThreadHint(client, {
      type: "COMMENT_THREADS_CHANGED",
      whiteboardId: "b1",
    });
    expect(spy).toHaveBeenLastCalledWith({
      queryKey: ["comment-threads", "whiteboard", "b1"],
    });
    expect(handleCommentThreadHint(client, { type: "PAGE_UPDATED" })).toBe(
      false,
    );
  });
});
