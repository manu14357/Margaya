import { describe, expect, it } from "vitest";
import {
  assignmentMinutes,
  awayOn,
  candidates,
  cellId,
  plannedMinutes,
  readCell,
  type StaffedAssignment,
  shiftMinutes,
} from "./staffing";

const assignment = (
  patch: Partial<StaffedAssignment> = {},
): StaffedAssignment => ({
  id: "a",
  userId: "ana",
  workCenterId: "mill",
  day: "2026-12-14",
  shiftId: null,
  hours: null,
  ...patch,
});
const board = {
  shifts: [
    { id: "early", start: "06:00", end: "14:00" },
    { id: "night", start: "22:00", end: "06:30" },
  ],
  workCenters: [
    { id: "mill", days: [{ day: "2026-12-14", openMinutes: 300 }] },
    { id: "saw", days: [{ day: "2026-12-14", openMinutes: 1440 }] },
  ],
};

describe("assignmentMinutes", () => {
  it("takes typed hours first, then the shift", () => {
    expect(
      assignmentMinutes(assignment({ hours: 2.5, shiftId: "early" }), board),
    ).toBe(150);
    expect(assignmentMinutes(assignment({ shiftId: "early" }), board)).toBe(
      480,
    );
  });

  it("counts a shift past midnight", () => {
    expect(shiftMinutes({ start: "22:00", end: "06:30" })).toBe(510);
  });

  it("never takes more than a working day from opening hours", () => {
    expect(assignmentMinutes(assignment(), board)).toBe(300);
    expect(assignmentMinutes(assignment({ workCenterId: "saw" }), board)).toBe(
      480,
    );
    // Closed that day, or a work center that isn't shown.
    expect(assignmentMinutes(assignment({ workCenterId: "x" }), board)).toBe(
      480,
    );
  });
});

it("adds up each person's week", () => {
  const minutes = plannedMinutes({
    ...board,
    assignments: [
      assignment({ shiftId: "early" }),
      assignment({ id: "b", day: "2026-12-15", hours: 4 }),
      assignment({ id: "c", userId: "tom" }),
    ],
  });
  expect(minutes.get("ana")).toBe(720);
  expect(minutes.get("tom")).toBe(300);
});

it("says when somebody is away", () => {
  const person = {
    away: [
      { from: "2026-12-14", to: "2026-12-15", hours: null },
      { from: "2026-12-16", to: "2026-12-16", hours: 2 },
    ],
  };
  expect(awayOn(person, "2026-12-13")).toBeNull();
  expect(awayOn(person, "2026-12-15")).toBe("day");
  expect(awayOn(person, "2026-12-16")).toBe(2);
});

it("offers people in the order they fit", () => {
  const person = (name: string, patch = {}) => ({
    id: name,
    name,
    workCenterId: null,
    away: [],
    ...patch,
  });
  const list = candidates(
    [
      person("away", {
        away: [{ from: "2026-12-14", to: "2026-12-14", hours: null }],
      }),
      person("busy"),
      person("free"),
      person("regular", { workCenterId: "mill" }),
      person("here"),
    ],
    [
      assignment({ userId: "busy", workCenterId: "saw" }),
      assignment({ userId: "here" }),
      assignment({ userId: "free", day: "2026-12-15" }),
    ],
    "mill",
    "2026-12-14",
  );
  expect(list.map(({ person: { name } }) => name)).toEqual([
    "regular",
    "free",
    "busy",
    "away",
  ]);
  expect(list[2]?.at).toEqual(["saw"]);
});

it("reads a cell back from its id", () => {
  expect(readCell(cellId("mill|2", "2026-12-14"))).toEqual({
    day: "2026-12-14",
    workCenterId: "mill|2",
  });
  expect(readCell("nothing")).toBeNull();
});
