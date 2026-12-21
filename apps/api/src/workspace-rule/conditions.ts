import { eq } from "drizzle-orm";
import db from "../database";
import { taskTable } from "../database/schema";
import { todayInTimezone } from "../utils/zoned-date";
import type { FlowCondition } from "./flow";
import type { LoadedRecord } from "./triggers";

// The condition steps of a rule's canvas (flow.ts), checked against the
// record as it is now. They read only what the engine already loaded plus
// the record's own task, and answer yes or no: never a value.

/** ISO weekday (1 Monday … 7 Sunday) of a YYYY-MM-DD day. */
export function isoWeekday(day: string): number {
  const [year, month, date] = day.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const weekday = new Date(Date.UTC(year, month - 1, date)).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

/** The pure part: everything but the task's priority. */
export function conditionHolds(
  condition: FlowCondition,
  facts: {
    record: Pick<LoadedRecord, "title" | "projectIds" | "task">;
    today: string;
    taskPriority: string | null;
  },
): boolean {
  switch (condition.type) {
    case "project_in":
      return facts.record.projectIds.some((id) =>
        condition.projectIds.includes(id),
      );
    case "title_contains":
      return facts.record.title
        .toLocaleLowerCase()
        .includes(condition.text.toLocaleLowerCase());
    case "has_task":
      return facts.record.task !== null;
    case "task_priority_is":
      return (
        facts.taskPriority !== null &&
        (condition.priorities as readonly string[]).includes(facts.taskPriority)
      );
    case "weekday_is":
      return condition.days.includes(isoWeekday(facts.today));
  }
}

async function taskPriority(record: LoadedRecord): Promise<string | null> {
  if (!record.task) return null;
  const [row] = await db
    .select({ priority: taskTable.priority })
    .from(taskTable)
    .where(eq(taskTable.id, record.task.id))
    .limit(1);
  return row?.priority ?? null;
}

export async function checkFlowCondition(
  condition: FlowCondition,
  record: LoadedRecord,
  timezone: string,
  now: Date,
): Promise<boolean> {
  return conditionHolds(condition, {
    record,
    today: todayInTimezone(timezone, now),
    taskPriority:
      condition.type === "task_priority_is" ? await taskPriority(record) : null,
  });
}
