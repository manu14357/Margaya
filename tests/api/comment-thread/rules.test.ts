import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

import {
  anchorKindFits,
  canDeleteThread,
  canDeleteThreadComment,
  canEditThreadComment,
  type ThreadCaller,
} from "../../../apps/api/src/comment-thread/rules";
import { createThreadBody } from "../../../apps/api/src/comment-thread/schema";
import { storedAnchor } from "../../../apps/api/src/comment-thread/store";

const caller = (patch: Partial<ThreadCaller> = {}): ThreadCaller => ({
  userId: "me",
  canComment: true,
  canUpdate: true,
  isManager: false,
  blocked: null,
  ...patch,
});

describe("comment thread rules", () => {
  it("keeps page anchors on pages and board anchors on boards", () => {
    expect(anchorKindFits("page", "text")).toBe(true);
    expect(anchorKindFits("page", "block")).toBe(true);
    expect(anchorKindFits("page", "point")).toBe(false);
    expect(anchorKindFits("whiteboard", "element")).toBe(true);
    expect(anchorKindFits("whiteboard", "text")).toBe(false);
  });

  it("lets only the author edit, while commenting is open", () => {
    expect(canEditThreadComment({ userId: "me" }, caller())).toBe(true);
    expect(canEditThreadComment({ userId: "other" }, caller())).toBe(false);
    expect(
      canEditThreadComment({ userId: "me" }, caller({ canComment: false })),
    ).toBe(false);
    // Moderators delete but never rewrite other people's words.
    expect(
      canEditThreadComment({ userId: "other" }, caller({ isManager: true })),
    ).toBe(false);
  });

  it("lets the author (with edit rights) or a moderator delete", () => {
    expect(canDeleteThreadComment({ userId: "me" }, caller())).toBe(true);
    expect(
      canDeleteThreadComment({ userId: "me" }, caller({ canUpdate: false })),
    ).toBe(false);
    expect(canDeleteThreadComment({ userId: "other" }, caller())).toBe(false);
    expect(
      canDeleteThreadComment({ userId: "other" }, caller({ isManager: true })),
    ).toBe(true);
    // An archived target still lets authors take their words back.
    expect(
      canDeleteThreadComment(
        { userId: "me" },
        caller({ canComment: false, blocked: "archived" }),
      ),
    ).toBe(true);
    expect(canDeleteThread({ createdById: "me" }, caller())).toBe(true);
    expect(canDeleteThread({ createdById: null }, caller())).toBe(false);
    expect(
      canDeleteThread({ createdById: null }, caller({ isManager: true })),
    ).toBe(true);
  });
});

describe("storedAnchor", () => {
  it("defaults to the whole page or board", () => {
    expect(storedAnchor("page", undefined)).toEqual({
      anchorKind: "page",
      anchor: null,
      quote: null,
    });
    expect(storedAnchor("whiteboard", undefined).anchorKind).toBe("board");
  });

  it("keeps only the fields the kind uses, and a short flat quote", () => {
    const stored = storedAnchor("page", {
      kind: "text",
      start: "AQID",
      end: "BAUG",
      elementId: "stray",
      x: 4,
      quote: "  two\n\nlines  ",
    });
    expect(stored).toEqual({
      anchorKind: "text",
      anchor: { start: "AQID", end: "BAUG" },
      quote: "two lines",
    });
    const long = storedAnchor("whiteboard", {
      kind: "element",
      elementId: "el-1",
      x: 10,
      y: 20,
      quote: "x".repeat(900),
    });
    expect(long.anchor).toEqual({ elementId: "el-1", x: 10, y: 20 });
    expect(long.quote?.length).toBe(500);
  });

  it("refuses an anchor of the other target", () => {
    expect(() => storedAnchor("page", { kind: "point", x: 1, y: 2 })).toThrow(
      /doesn't fit/,
    );
  });
});

describe("createThreadBody", () => {
  it("needs the fields of the anchor's kind", () => {
    expect(
      createThreadBody.safeParse({ content: "Hi", anchor: { kind: "text" } })
        .success,
    ).toBe(false);
    expect(
      createThreadBody.safeParse({
        content: "Hi",
        anchor: { kind: "text", start: "AQID", end: "AQIE" },
      }).success,
    ).toBe(true);
    expect(
      createThreadBody.safeParse({
        content: "Hi",
        anchor: { kind: "point", x: 1 },
      }).success,
    ).toBe(false);
    expect(createThreadBody.safeParse({ content: "  " }).success).toBe(false);
  });

  it("refuses positions that aren't base64", () => {
    expect(
      createThreadBody.safeParse({
        content: "Hi",
        anchor: { kind: "block", start: "<script>" },
      }).success,
    ).toBe(false);
  });
});
