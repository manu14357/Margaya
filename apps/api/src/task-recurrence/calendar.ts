import { and, eq } from "drizzle-orm";
import db from "../database";
import {
  projectTable,
  taskRecurrenceTable,
  taskTable,
  workspaceTable,
} from "../database/schema";
import { nextScheduledRun, type WorkCalendar } from "./rule";
import { patternOf } from "./rules";

/**
 * After a workspace's working days or holidays change: scheduled repeats
 * that skip non-working days get the day their next occurrence lands on
 * now. Each rule is locked, as creating its next instance locks it.
 */
export async function refreshScheduledRuns(workspaceId: string) {
  await db.transaction(async (tx) => {
    const [calendar]: WorkCalendar[] = await tx
      .select({
        workingDays: workspaceTable.workingDays,
        holidays: workspaceTable.holidays,
      })
      .from(workspaceTable)
      .where(eq(workspaceTable.id, workspaceId))
      .limit(1);
    if (!calendar) return;
    const rows = await tx
      .select({ rule: taskRecurrenceTable })
      .from(taskRecurrenceTable)
      .innerJoin(taskTable, eq(taskTable.id, taskRecurrenceTable.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .where(
        and(
          eq(projectTable.workspaceId, workspaceId),
          eq(taskRecurrenceTable.trigger, "schedule"),
          eq(taskRecurrenceTable.skipNonWorkingDays, true),
        ),
      )
      .for("update", { of: taskRecurrenceTable });
    for (const { rule } of rows) {
      const nextRunDate = nextScheduledRun(patternOf(rule), calendar);
      if (nextRunDate === rule.nextRunDate) continue;
      await tx
        .update(taskRecurrenceTable)
        .set({ nextRunDate })
        .where(eq(taskRecurrenceTable.id, rule.id));
    }
  });
}
