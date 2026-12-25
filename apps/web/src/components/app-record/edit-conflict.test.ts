import { describe, expect, it } from "vitest";
import { mergeEdits } from "./edit-conflict";

const opened = { quantity: "10", note: "", breaks: [{ quantity: "1" }] };

describe("mergeEdits", () => {
  it("is quiet when nobody else changed anything", () => {
    expect(
      mergeEdits(opened, { ...opened, note: "Mine" }, structuredClone(opened)),
    ).toBeNull();
  });

  it("keeps their change beside mine", () => {
    expect(
      mergeEdits(
        opened,
        { ...opened, note: "Mine" },
        { ...opened, quantity: "12" },
      ),
    ).toEqual({
      draft: { ...opened, quantity: "12", note: "Mine" },
      clashes: [],
    });
  });

  it("names the fields we both changed, and leaves mine in the form", () => {
    expect(
      mergeEdits(
        opened,
        { ...opened, quantity: "15" },
        { ...opened, quantity: "12", breaks: [{ quantity: "5" }] },
      ),
    ).toEqual({
      draft: { ...opened, quantity: "15", breaks: [{ quantity: "5" }] },
      clashes: ["quantity"],
    });
    // Both typed the same: nothing to say about that field.
    expect(
      mergeEdits(
        opened,
        { ...opened, quantity: "12" },
        { ...opened, quantity: "12" },
      )?.clashes,
    ).toEqual([]);
  });
});
