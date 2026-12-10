import { and, eq, isNotNull, sql } from "drizzle-orm";
import db from "../database";
import {
  gaugeTable,
  qualitySettingsTable,
  registerItemTable,
  taskRegisterItemTable,
  workspaceAppTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { canSeeProject } from "../project/visibility";
import { HOURLY_JOB_HOLD_MS, withJobLease } from "../scheduler/leader-lock";
import { archivedTaskLanding } from "../task/archive";
import createTask from "../task/controllers/create-task";
import { filterAssignableUsers } from "../utils/assert-assignable-user";
import { QUALITY_APP } from "./platform";
import { gaugeStatus } from "./rules";
import { DEFAULT_QUALITY_SETTINGS, gaugeClock } from "./settings";

// Gauges falling due: hourly, on one instance at a time (leader lease, the
// pattern of the audit retention job), with or without Redis. Each gauge is
// alerted once per due date: the claim is a conditional update of
// alerted_due_at, so two instances never both alert. With a calibration
// project set, a calibration task opens there, linked to the gauge and
// assigned to its owner.

export const GAUGE_DUE_LEASE = "quality-gauge-due";
const LEASE_MS = 10 * 60 * 1000;
const BATCH = 200;

export type GaugeDueOutcome = {
  degraded: boolean;
  alerted: number;
  tasks: number;
};

async function openCalibrationTask(gauge: {
  registerItemId: string;
  workspaceId: string;
  number: string;
  name: string;
  ownerId: string | null;
  createdBy: string | null;
  nextCalibrationDue: Date;
  projectId: string;
}): Promise<string | null> {
  const creator = gauge.ownerId ?? gauge.createdBy;
  if (!creator) return null;
  if (
    !(await filterAssignableUsers([creator], gauge.workspaceId)).has(creator)
  ) {
    return null;
  }
  if (!(await canSeeProject(creator, gauge.projectId))) return null;
  const landing = await archivedTaskLanding(db, gauge.projectId, "entry");
  const task = await createTask({
    projectId: gauge.projectId,
    currentUserId: creator,
    title: `${gauge.number} · ${gauge.name}`.slice(0, 200),
    status: landing.status,
    assigneeIds: gauge.ownerId ? [gauge.ownerId] : [],
    dueDate: gauge.nextCalibrationDue,
    priority: "high",
  });
  await db
    .insert(taskRegisterItemTable)
    .values({
      taskId: task.id,
      registerItemId: gauge.registerItemId,
      createdBy: creator,
    })
    .onConflictDoNothing();
  return task.id;
}

async function alertOnce(now: Date): Promise<GaugeDueOutcome> {
  // Gauges of workspaces with the app on whose due date is within the
  // workspace's warning window (or past) and not yet alerted.
  const dueSoonDays = sql`coalesce(${qualitySettingsTable.dueSoonDays}, ${DEFAULT_QUALITY_SETTINGS.dueSoonDays})`;
  const rows = await db
    .select({
      registerItemId: gaugeTable.registerItemId,
      workspaceId: gaugeTable.workspaceId,
      number: gaugeTable.number,
      name: registerItemTable.name,
      ownerId: gaugeTable.ownerId,
      createdBy: gaugeTable.createdBy,
      nextCalibrationDue: gaugeTable.nextCalibrationDue,
      dueTaskId: gaugeTable.dueTaskId,
      lastResult: gaugeTable.lastResult,
      lastCalibratedAt: gaugeTable.lastCalibratedAt,
      calibrationProjectId: qualitySettingsTable.calibrationProjectId,
    })
    .from(gaugeTable)
    .innerJoin(
      registerItemTable,
      eq(registerItemTable.id, gaugeTable.registerItemId),
    )
    .innerJoin(
      workspaceAppTable,
      and(
        eq(workspaceAppTable.workspaceId, gaugeTable.workspaceId),
        eq(workspaceAppTable.appKey, QUALITY_APP),
        eq(workspaceAppTable.enabled, true),
      ),
    )
    .leftJoin(
      qualitySettingsTable,
      eq(qualitySettingsTable.workspaceId, gaugeTable.workspaceId),
    )
    .where(
      and(
        isNotNull(gaugeTable.nextCalibrationDue),
        sql`${registerItemTable.status} <> 'retired'`,
        // The cast matters: PostgreSQL reads an untyped parameter next to an
        // interval as an interval, and the comparison then fails.
        sql`${gaugeTable.nextCalibrationDue} <= ${now}::timestamptz + (${dueSoonDays} * interval '1 day')`,
        sql`${gaugeTable.alertedDueAt} is distinct from ${gaugeTable.nextCalibrationDue}`,
      ),
    )
    .limit(BATCH);

  let alerted = 0;
  let tasks = 0;
  let degraded = false;
  for (const row of rows) {
    if (!row.nextCalibrationDue) continue;
    const [claimed] = await db
      .update(gaugeTable)
      .set({ alertedDueAt: row.nextCalibrationDue })
      .where(
        and(
          eq(gaugeTable.registerItemId, row.registerItemId),
          sql`${gaugeTable.alertedDueAt} is distinct from ${gaugeTable.nextCalibrationDue}`,
          eq(gaugeTable.nextCalibrationDue, row.nextCalibrationDue),
        ),
      )
      .returning({ registerItemId: gaugeTable.registerItemId });
    if (!claimed) continue;
    alerted += 1;
    let taskId: string | null = null;
    if (row.calibrationProjectId && !row.dueTaskId) {
      try {
        taskId = await openCalibrationTask({
          ...row,
          nextCalibrationDue: row.nextCalibrationDue,
          projectId: row.calibrationProjectId,
        });
        if (taskId) {
          tasks += 1;
          await db
            .update(gaugeTable)
            .set({ dueTaskId: taskId })
            .where(eq(gaugeTable.registerItemId, row.registerItemId));
        }
      } catch (error) {
        degraded = true;
        console.error("quality: failed to open a calibration task", error);
      }
    }
    await publishEvent("quality.gauge_due", {
      workspaceId: row.workspaceId,
      registerItemId: row.registerItemId,
      gaugeNumber: row.number,
      dueAt: row.nextCalibrationDue.toISOString(),
      overdue:
        gaugeStatus(
          { ...row, lastResult: "pass" },
          now,
          await gaugeClock(row.workspaceId),
        ) === "overdue",
      failed: row.lastResult === "fail",
      taskId,
    });
  }
  return { degraded, alerted, tasks };
}

/** The scheduler entry: one bounded pass on one instance at a time. */
export function runGaugeDueAlerts(now: Date = new Date()) {
  return withJobLease(
    GAUGE_DUE_LEASE,
    () => alertOnce(now),
    () => ({ degraded: false, alerted: 0, tasks: 0 }),
    { leaseMs: LEASE_MS, holdMs: HOURLY_JOB_HOLD_MS },
  );
}
