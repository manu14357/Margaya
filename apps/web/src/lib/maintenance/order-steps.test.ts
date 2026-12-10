import { describe, expect, it } from "vitest";
import { orderStepIndex, orderStepMoves } from "./order-steps";

const columns = [
  { slug: "done", position: 3, group: "completed" },
  { slug: "to-do", position: 1, group: "unstarted" },
  { slug: "triage", position: 0, group: "triage" },
  { slug: "doing", position: 2, group: "started" },
  { slug: "review", position: 2.5, group: "started" },
  { slug: "wont-do", position: 4, group: "cancelled" },
];

const moves = (status: Parameters<typeof orderStepMoves>[0]) =>
  orderStepMoves(status, columns).map((move) => [move.step, move.column.slug]);

describe("order step moves", () => {
  it("offers start, complete and cancel while the order waits", () => {
    expect(moves("open")).toEqual([
      ["start", "doing"],
      ["complete", "done"],
      ["cancel", "wont-do"],
    ]);
    expect(moves("assigned")).toEqual(moves("open"));
  });

  it("drops start once work is in progress", () => {
    expect(moves("in_progress")).toEqual([
      ["complete", "done"],
      ["cancel", "wont-do"],
    ]);
  });

  it("reopens a closed order into the entry column, never triage", () => {
    expect(moves("completed")).toEqual([["reopen", "to-do"]]);
    expect(moves("cancelled")).toEqual([["reopen", "to-do"]]);
  });

  it("leaves out a step whose group has no column", () => {
    const plain = columns.filter((column) => column.group !== "cancelled");
    expect(orderStepMoves("open", plain).map((move) => move.step)).toEqual([
      "start",
      "complete",
    ]);
  });

  it("places the status on the three-step track", () => {
    expect(orderStepIndex("open")).toBe(0);
    expect(orderStepIndex("assigned")).toBe(0);
    expect(orderStepIndex("in_progress")).toBe(1);
    expect(orderStepIndex("completed")).toBe(2);
    expect(orderStepIndex("cancelled")).toBe(2);
  });
});
