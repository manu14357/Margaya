import { createElement } from "@margaya/whiteboard";
import { describe, expect, it } from "vitest";
import type { CommentThread } from "@/types/comment-thread";
import { pinAnchor, pinPosition } from "./comment-pins";

describe("comment pins", () => {
  it("anchors a pin to the element under it, else to the point", () => {
    const sticky = createElement("sticky", {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    });
    expect(pinAnchor([sticky], { x: 50.4, y: 50.6 }, 1)).toMatchObject({
      kind: "element",
      elementId: sticky.id,
      x: 50,
      y: 51,
    });
    expect(pinAnchor([sticky], { x: 500, y: 500 }, 1)).toEqual({
      kind: "point",
      x: 500,
      y: 500,
    });
  });

  it("follows the element, and falls back to the dropped point", () => {
    const sticky = createElement("sticky", {
      x: 10,
      y: 20,
      width: 100,
      height: 50,
    });
    const thread = {
      anchorKind: "element",
      anchor: { elementId: sticky.id, x: 30, y: 40 },
    } as Pick<CommentThread, "anchorKind" | "anchor">;
    expect(pinPosition(thread, () => sticky)).toEqual({
      x: 110,
      y: 20,
      detached: false,
    });
    expect(pinPosition(thread, () => undefined)).toEqual({
      x: 30,
      y: 40,
      detached: true,
    });
    expect(
      pinPosition({ anchorKind: "board", anchor: null }, () => undefined),
    ).toBeNull();
  });
});
