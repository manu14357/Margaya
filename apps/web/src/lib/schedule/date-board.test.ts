import { describe, expect, it } from "vitest";
import { dateColumns, droppedDate } from "./date-board";

const order = (number: string, dueDate: string | null) => ({
  id: number,
  number,
  dueDate,
});
const weekday = (day: string) => ![0, 6].includes(new Date(day).getUTCDay());
const MONDAY = "2026-12-14";

describe("dateColumns", () => {
  it("has a column for each working day and one without a date", () => {
    expect(dateColumns([], MONDAY, weekday)).toEqual([
      { id: "2026-12-14", orders: [], sets: "2026-12-14" },
      { id: "2026-12-15", orders: [], sets: "2026-12-15" },
      { id: "2026-12-16", orders: [], sets: "2026-12-16" },
      { id: "2026-12-17", orders: [], sets: "2026-12-17" },
      { id: "2026-12-18", orders: [], sets: "2026-12-18" },
      { id: "none", orders: [], sets: null },
    ]);
  });

  it("keeps what is due before, after and on a closed day in sight", () => {
    const columns = dateColumns(
      [
        order("WO-10", "2026-12-14"),
        order("WO-9", "2026-12-14"),
        order("WO-1", "2026-12-01"),
        order("WO-2", "2026-12-19"),
        order("WO-3", "2026-12-21"),
        order("WO-4", null),
      ],
      MONDAY,
      weekday,
    );
    expect(
      columns.map(({ id, orders }) => [id, orders.map((one) => one.id)]),
    ).toEqual([
      ["earlier", ["WO-1"]],
      ["2026-12-14", ["WO-9", "WO-10"]],
      ["2026-12-15", []],
      ["2026-12-16", []],
      ["2026-12-17", []],
      ["2026-12-18", []],
      ["2026-12-19", ["WO-2"]],
      ["later", ["WO-3"]],
      ["none", ["WO-4"]],
    ]);
  });
});

describe("droppedDate", () => {
  const columns = dateColumns(
    [order("a", "2026-12-01"), order("b", "2026-12-15"), order("c", null)],
    MONDAY,
    weekday,
  );

  it("is the day of the column, or no date", () => {
    expect(droppedDate(columns, "a", "2026-12-16")).toBe("2026-12-16");
    expect(droppedDate(columns, "b", "none")).toBeNull();
  });

  it("is nothing where the card was, or where no day can be read", () => {
    expect(droppedDate(columns, "b", "2026-12-15")).toBeUndefined();
    expect(droppedDate(columns, "c", "none")).toBeUndefined();
    expect(droppedDate(columns, "b", "earlier")).toBeUndefined();
    expect(droppedDate(columns, "b", "gone")).toBeUndefined();
    expect(droppedDate(columns, "x", "none")).toBeUndefined();
  });
});
