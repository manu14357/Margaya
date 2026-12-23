import type { StaffingWarning } from "./codes";

// What is odd about putting somebody somewhere. Pure. It warns, and people
// decide: the person in the office knows why.

export type StaffingFacts = {
  overtime: boolean;
  /** A holiday, or a day the work center doesn't work. */
  closed: boolean;
  /** Away on that day, all of it or a part. */
  away: boolean;
  /** Lacks what work there asks for. */
  unskilled: boolean;
  shiftId: string | null;
  ownShiftId: string | null;
  /** Minutes planned that day and week, this one included, no overtime. */
  dayMinutes: number;
  weekMinutes: number;
  /** A usual day and, when it is agreed, a usual week. */
  usualDayMinutes: number;
  usualWeekMinutes: number | null;
};

export function staffingWarnings(facts: StaffingFacts): StaffingWarning[] {
  const warnings: StaffingWarning[] = [];
  if (facts.away) warnings.push("away");
  if (facts.unskilled) warnings.push("no_skill");
  // Overtime is the answer to the other three.
  if (facts.overtime) return warnings;
  if (facts.shiftId && facts.ownShiftId && facts.shiftId !== facts.ownShiftId) {
    warnings.push("other_shift");
  }
  if (
    facts.dayMinutes > facts.usualDayMinutes ||
    (facts.usualWeekMinutes !== null &&
      facts.weekMinutes > facts.usualWeekMinutes)
  ) {
    warnings.push("too_many_hours");
  }
  if (facts.closed) warnings.push("closed_day");
  return warnings;
}

/** English for API callers; the web says it by code. */
export const WARNING_MESSAGES: Record<StaffingWarning, string> = {
  away: "This person is away on that day.",
  no_skill: "This person doesn't have a skill the work there needs.",
  other_shift: "This person usually works in another shift.",
  too_many_hours: "That is more than this person's usual hours.",
  closed_day: "Nobody works there on that day.",
};
