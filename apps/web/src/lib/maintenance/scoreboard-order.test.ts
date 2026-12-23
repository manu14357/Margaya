import { describe, expect, it } from "vitest";
import { scoreboardOrder } from "./scoreboard-order";

describe("scoreboardOrder", () => {
  it("puts down work centers first, then alerts, keeping the given order", () => {
    const items = [
      { id: "a", down: false, state: "good" },
      { id: "b", down: false, state: "alert" },
      { id: "c", down: true, state: "good" },
      { id: "d", down: false, state: "good" },
      { id: "e", down: true, state: "alert" },
      { id: "f", down: false, state: "alert" },
    ];
    expect(scoreboardOrder(items).map((item) => item.id)).toEqual([
      "c",
      "e",
      "b",
      "f",
      "a",
      "d",
    ]);
  });

  it("does not change the list it is given", () => {
    const items = [
      { id: "a", down: false, state: "good" },
      { id: "b", down: true, state: "good" },
    ];
    scoreboardOrder(items);
    expect(items.map((item) => item.id)).toEqual(["a", "b"]);
  });
});
