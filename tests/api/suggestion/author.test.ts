import { describe, expect, it } from "vitest";
import { visibleAuthor } from "../../../apps/api/src/suggestion/service";

// Who learns who sent an idea: its author always, reviewers only when it
// was sent with a name.

describe("the author of an idea", () => {
  it("is the reader's own idea, anonymous or not", () => {
    expect(visibleAuthor({ anonymous: true, createdBy: "u1" }, "u1")).toBe(
      "self",
    );
    expect(visibleAuthor({ anonymous: false, createdBy: "u1" }, "u1")).toBe(
      "self",
    );
  });

  it("is shown to others only when it was sent with a name", () => {
    expect(visibleAuthor({ anonymous: false, createdBy: "u1" }, "u2")).toBe(
      "shown",
    );
    expect(visibleAuthor({ anonymous: true, createdBy: "u1" }, "u2")).toBe(
      "hidden",
    );
  });

  it("stays hidden once the author left the workspace", () => {
    expect(visibleAuthor({ anonymous: true, createdBy: null }, "u2")).toBe(
      "hidden",
    );
  });
});
