import { Cron } from "croner";
import { isValidTimezone } from "../utils/zoned-date";
import {
  type AutomationTrigger,
  SCHEDULE_HOUR_STEPS,
  SCHEDULE_MINUTE_STEPS,
} from "./vocabulary";

// When timed rules are due. A schedule trigger becomes a five-field cron
// pattern evaluated in a time zone (croner, as the scheduler and agent
// schedules use); not_started_within is looked at every minute. The timer
// job (jobs.ts) keeps the next due time in automation_rule.next_run_at.

type ScheduleTrigger = Extract<AutomationTrigger, { type: "schedule" }>;

export const DEFAULT_SCHEDULE_TIME = "09:00";
/** How often not_started_within rules are checked. */
export const ESCALATION_CHECK_MS = 60_000;

/** Problems with a schedule's shape, as "path: message" lines. */
export function scheduleIssues(
  trigger: ScheduleTrigger,
  path = "trigger",
): string[] {
  const issues: string[] = [];
  const clock = trigger.repeat === "hours" || trigger.repeat === "minutes";
  if (clock) {
    const steps: readonly number[] =
      trigger.repeat === "hours" ? SCHEDULE_HOUR_STEPS : SCHEDULE_MINUTE_STEPS;
    if (trigger.every === undefined || !steps.includes(trigger.every)) {
      issues.push(`${path}.every: choose one of ${steps.join(", ")}`);
    }
    if (trigger.time !== undefined || trigger.days !== undefined) {
      issues.push(`${path}: time and days are for daily, weekdays and weekly`);
    }
  } else {
    if (trigger.every !== undefined) {
      issues.push(`${path}.every: only for hours and minutes`);
    }
    if (trigger.repeat === "weekly" && !trigger.days?.length) {
      issues.push(`${path}.days: choose at least one weekday`);
    }
    if (trigger.repeat !== "weekly" && trigger.days !== undefined) {
      issues.push(`${path}.days: only for weekly`);
    }
  }
  if (trigger.timezone !== undefined && !isValidTimezone(trigger.timezone)) {
    issues.push(`${path}.timezone: not an IANA time zone`);
  }
  return issues;
}

/** The five-field cron pattern of a schedule. */
export function scheduleCron(trigger: ScheduleTrigger): string {
  const [hour, minute] = (trigger.time ?? DEFAULT_SCHEDULE_TIME)
    .split(":")
    .map(Number) as [number, number];
  switch (trigger.repeat) {
    case "daily":
      return `${minute} ${hour} * * *`;
    case "weekdays":
      return `${minute} ${hour} * * 1-5`;
    case "weekly": {
      const days = [...new Set(trigger.days ?? [1])].sort((a, b) => a - b);
      return `${minute} ${hour} * * ${days.join(",")}`;
    }
    case "hours": {
      const every = trigger.every ?? 1;
      return every === 1 ? "0 * * * *" : `0 */${every} * * *`;
    }
    case "minutes":
      return `*/${trigger.every ?? 15} * * * *`;
  }
}

/** The schedule's time zone: its own, else the workspace's. */
export function scheduleTimezone(
  trigger: ScheduleTrigger,
  workspaceTimezone: string,
): string {
  return trigger.timezone && isValidTimezone(trigger.timezone)
    ? trigger.timezone
    : workspaceTimezone;
}

/** The first run strictly after `after`, or null when there is none. */
export function nextScheduleRun(
  trigger: ScheduleTrigger,
  timezone: string,
  after: Date,
): Date | null {
  try {
    return (
      new Cron(scheduleCron(trigger), { timezone, paused: true }).nextRun(
        after,
      ) ?? null
    );
  } catch {
    return null;
  }
}

/**
 * When the timer job should next look at a rule with this trigger: the next
 * schedule slot, the next minute for not_started_within, null otherwise.
 */
export function nextTimerRun(
  trigger: AutomationTrigger,
  workspaceTimezone: string,
  after: Date,
): Date | null {
  if (trigger.type === "schedule") {
    return nextScheduleRun(
      trigger,
      scheduleTimezone(trigger, workspaceTimezone),
      after,
    );
  }
  if (trigger.type === "not_started_within") {
    return new Date(after.getTime() + ESCALATION_CHECK_MS);
  }
  return null;
}
