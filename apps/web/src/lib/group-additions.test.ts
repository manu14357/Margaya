import { describe, expect, it } from "vitest";
import { groupAdditions } from "./group-additions";

const people = [{ id: "a" }, { id: "b" }, { id: "c" }];

describe("groupAdditions", () => {
  it("adds the group's assignable people who aren't assigned yet", () => {
    expect(groupAdditions(["a", "b", "c"], people, ["b"], 10)).toEqual([
      "a",
      "c",
    ]);
  });

  it("skips people who can't be assigned here", () => {
    expect(groupAdditions(["x", "a"], people, [], 10)).toEqual(["a"]);
  });

  it("stops at the room left", () => {
    expect(groupAdditions(["a", "b", "c"], people, [], 2)).toEqual(["a", "b"]);
    expect(groupAdditions(["a"], people, [], 0)).toEqual([]);
  });

  it("adds nobody when everyone is already assigned", () => {
    expect(groupAdditions(["a", "b"], people, ["a", "b"], 5)).toEqual([]);
  });
});
