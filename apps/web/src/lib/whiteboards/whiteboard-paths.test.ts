import { describe, expect, it } from "vitest";
import { whiteboardEntityLink } from "./whiteboard-paths";

describe("whiteboardEntityLink", () => {
  it("opens a favorite or recent board in its project", () => {
    expect(
      whiteboardEntityLink.path(
        { type: "whiteboard", id: "wb1", icon: null, projectId: "p1" },
        "w1",
      ),
    ).toBe("/dashboard/workspace/w1/project/p1/whiteboards/wb1");
  });

  it("can't open a board without its project", () => {
    expect(
      whiteboardEntityLink.path(
        { type: "whiteboard", id: "wb1", icon: null, projectId: null },
        "w1",
      ),
    ).toBeNull();
  });
});
