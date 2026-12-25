import {
  nextWorkingDay,
  occurrenceAfter,
  occurrenceLandingAfter,
  type RecurrencePattern,
  type WorkCalendar,
  weekdayOf,
} from "../task-recurrence/rule";
import { shiftDate } from "../utils/calendar-date";
import { MAX_CATCH_UP_PER_RUN, type PlanFrequency } from "./types";

// Pure date maths of preventive plans, on workspace-local calendar dates
// ("YYYY-MM-DD"). It reuses the task-recurrence rules: quarterly is monthly
// every three months, and with "skip non-working days" an occurrence lands on
// the next working day; occurrences that land on the same day collapse into
// one, so a daily plan skips weekends instead of piling up on Monday.
//
// A plan's `nextDueDate` is the landing day of the next occurrence not yet
// created. It is also the occurrence key of the order it creates, so the
// unique (plan, occurrence date) index refuses a second order for it.

export type PlanRule = {
  frequency: PlanFrequency;
  interval: number;
  weekdays: readonly number[];
  skipNonWorkingDays: boolean;
  anchorDate: string;
};

/** The plan as a recurrence pattern (no end, no count). */
export function patternOfPlan(plan: PlanRule): RecurrencePattern {
  const frequency = plan.frequency;
  const quarterly = frequency === "quarterly";
  return {
    frequency: frequency === "quarterly" ? "monthly" : frequency,
    interval: Math.max(1, plan.interval) * (quarterly ? 3 : 1),
    weekdays:
      plan.frequency === "weekly" && plan.weekdays.length > 0
        ? [...plan.weekdays]
        : null,
    monthDay: null,
    monthWeek: null,
    monthWeekday: null,
    skipNonWorkingDays: plan.skipNonWorkingDays,
    movedDays: 0,
    anchorDate: plan.anchorDate,
    endDate: null,
    maxOccurrences: null,
    occurrenceCount: 0,
  };
}

/** The first of a weekly plan's chosen weekdays from `day` on. */
export function onPlanWeekday(
  rule: Pick<PlanRule, "frequency" | "weekdays">,
  day: string,
): string {
  if (rule.frequency !== "weekly" || rule.weekdays.length === 0) return day;
  for (let ahead = 0; ahead < 7; ahead++) {
    const next = shiftDate(day, ahead);
    if (rule.weekdays.includes(weekdayOf(next))) return next;
  }
  return day;
}

/**
 * The anchor of a new plan: the start date given, or one interval from today
 * (so a new plan never creates an order that is overdue already). A plan for
 * Tuesdays that starts on a Thursday starts on the Tuesday after.
 */
export function initialAnchor(
  rule: Omit<PlanRule, "anchorDate">,
  today: string,
  startDate?: string,
): string {
  if (startDate) return onPlanWeekday(rule, startDate);
  return occurrenceAfter(patternOfPlan({ ...rule, anchorDate: today }), today);
}

/** The day the anchor occurrence lands on. */
export function firstLanding(plan: PlanRule, calendar: WorkCalendar): string {
  return plan.skipNonWorkingDays
    ? nextWorkingDay(plan.anchorDate, calendar)
    : plan.anchorDate;
}

/** The landing day of the first occurrence strictly after `day`. */
export function landingAfter(
  plan: PlanRule,
  day: string,
  calendar: WorkCalendar,
): string {
  if (day < plan.anchorDate) {
    const first = firstLanding(plan, calendar);
    if (first > day) return first;
  }
  return occurrenceLandingAfter(patternOfPlan(plan), day, calendar).landsOn;
}

/** The first landing on or after `day`. */
export function landingOnOrAfter(
  plan: PlanRule,
  day: string,
  calendar: WorkCalendar,
): string {
  return landingAfter(plan, shiftDate(day, -1), calendar);
}

/**
 * Catch-up: every occurrence from `nextDueDate` whose order is due to be
 * created by `today` (its landing day minus the lead days), at most `limit`
 * per run. Never one ahead of its lead days. Returns the days to create and
 * the next due date after them.
 */
export function dueOccurrences(
  plan: PlanRule & { nextDueDate: string | null; leadDays: number },
  today: string,
  calendar: WorkCalendar,
  limit = MAX_CATCH_UP_PER_RUN,
): { days: string[]; nextDueDate: string | null } {
  let next = plan.nextDueDate;
  const days: string[] = [];
  while (
    next &&
    days.length < limit &&
    shiftDate(next, -plan.leadDays) <= today
  ) {
    days.push(next);
    const after = landingAfter(plan, next, calendar);
    // A calendar without working days cannot move on; stop rather than loop.
    if (after <= next) {
      next = null;
      break;
    }
    next = after;
  }
  return { days, nextDueDate: next };
}

export type PlanRuleField =
  | "frequency"
  | "interval"
  | "weekdays"
  | "skipNonWorkingDays"
  | "startDate";

/** The parts of the rule an edit really changes; the same values are none. */
export function ruleChanges(
  before: PlanRule,
  after: Omit<PlanRule, "anchorDate">,
  startDate?: string,
): PlanRuleField[] {
  const days = (value: readonly number[]) => [...value].sort().join();
  const out: PlanRuleField[] = [];
  if (before.frequency !== after.frequency) out.push("frequency");
  if (before.interval !== after.interval) out.push("interval");
  if (days(before.weekdays) !== days(after.weekdays)) out.push("weekdays");
  if (before.skipNonWorkingDays !== after.skipNonWorkingDays)
    out.push("skipNonWorkingDays");
  if (startDate && startDate !== before.anchorDate) out.push("startDate");
  return out;
}

/** Pure: a plan that takes its work center offline needs a duration. */
export function planProblem(plan: {
  takesOffline: boolean;
  estimatedMinutes: number | null;
  frequency: PlanFrequency;
  weekdays: readonly number[];
}): string | null {
  if (plan.takesOffline && !plan.estimatedMinutes) {
    return "Add an estimated duration to take the work center offline";
  }
  if (plan.frequency !== "weekly" && plan.weekdays.length > 0) {
    return "Weekdays apply to weekly plans only";
  }
  return null;
}
