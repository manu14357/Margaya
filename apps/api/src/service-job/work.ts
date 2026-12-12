import { divideDecimal, roundDecimal } from "@margaya/apps";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  salesInvoiceTable,
  serviceAssignmentTable,
  serviceJobLineTable,
  timeEntryTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { assertProjectFeatureEnabled } from "../project/features";
import createTimeEntry from "../time-entry/controllers/create-time-entry";
import stopTimeEntry from "../time-entry/controllers/stop-time-entry";
import { assertOpen, type JobCall, onJob } from "./action";
import { loadServiceJob, moveServiceJob, type ServiceJobRow } from "./service";

// The time of a job is the time of its task. Timers here are the same time
// entries as everywhere else; starting one also starts the job.

export type WorkedTime = {
  seconds: number;
  billableSeconds: number;
  /** Timers running now, whoever started them. */
  running: { id: string; userId: string | null; startTime: Date }[];
};

/** Finished time on the job's task, and what still runs. */
export async function workedTime(
  executor: Executor,
  taskId: string,
): Promise<WorkedTime> {
  const [[total], running] = await Promise.all([
    executor
      .select({
        seconds: sql<string>`coalesce(sum(${timeEntryTable.duration}), 0)::bigint`,
        billable: sql<string>`coalesce(sum(${timeEntryTable.duration}) filter (where ${timeEntryTable.billable}), 0)::bigint`,
      })
      .from(timeEntryTable)
      .where(
        and(
          eq(timeEntryTable.taskId, taskId),
          sql`${timeEntryTable.endTime} is not null`,
        ),
      ),
    executor
      .select({
        id: timeEntryTable.id,
        userId: timeEntryTable.userId,
        startTime: timeEntryTable.startTime,
      })
      .from(timeEntryTable)
      .where(
        and(eq(timeEntryTable.taskId, taskId), isNull(timeEntryTable.endTime)),
      )
      .orderBy(timeEntryTable.startTime),
  ]);
  return {
    seconds: Number(total?.seconds ?? 0),
    billableSeconds: Number(total?.billable ?? 0),
    running,
  };
}

/** Hours with two decimals, as an invoice shows them. */
export const hoursOf = (seconds: number): string =>
  roundDecimal(divideDecimal(String(Math.round(seconds)), "3600"), 2);

/** The invoice that stands for the job: not voided. */
export async function standingInvoice(
  executor: Executor,
  job: Pick<ServiceJobRow, "id" | "workspaceId">,
): Promise<{ id: string; number: string; status: string } | null> {
  const [invoice] = await executor
    .select({
      id: salesInvoiceTable.id,
      number: salesInvoiceTable.number,
      status: salesInvoiceTable.status,
    })
    .from(salesInvoiceTable)
    .where(
      and(
        eq(salesInvoiceTable.workspaceId, job.workspaceId),
        eq(salesInvoiceTable.serviceJobId, job.id),
        ne(salesInvoiceTable.status, "voided"),
      ),
    )
    .limit(1);
  return invoice ?? null;
}

/** Whether anything happened on the job, so that it can't just go away. */
export async function isTouched(
  executor: Executor,
  job: Pick<ServiceJobRow, "id" | "taskId" | "estimateSentAt">,
): Promise<boolean> {
  if (job.estimateSentAt) return true;
  const [row] = await executor
    .select({
      touched: sql<boolean>`
        exists (select 1 from ${timeEntryTable} where ${timeEntryTable.taskId} = ${job.taskId})
        or exists (select 1 from ${serviceJobLineTable} where ${serviceJobLineTable.jobId} = ${job.id} and ${serviceJobLineTable.stage} = 'used')
        or exists (select 1 from ${serviceAssignmentTable} where ${serviceAssignmentTable.jobId} = ${job.id})
        or exists (select 1 from ${salesInvoiceTable} where ${salesInvoiceTable.serviceJobId} = ${job.id})`,
    })
    .from(sql`(select 1) as one`);
  return row?.touched ?? false;
}

/** Starts the caller's timer on the job, and the job when it waits. */
export async function startJobTimer(
  call: JobCall & {
    /** A project-limited key or device: other timers are out of its reach. */
    stopWithinProjects?: readonly string[] | null;
  },
): Promise<null> {
  const { workspaceId, jobId, userId } = call;
  const job = await loadServiceJob(db, workspaceId, jobId);
  assertOpen(job, "start_timer");
  await assertProjectFeatureEnabled(job.projectId, "timeTracking");
  const { running } = await workedTime(db, job.taskId);
  if (running.some((entry) => entry.userId === userId)) return null;
  await createTimeEntry({
    taskId: job.taskId,
    userId,
    startTime: new Date(),
    stopWithinProjects: call.stopWithinProjects,
    billable: job.coverage === "billable",
  });
  if (job.status !== "in_progress") {
    await onJob(
      { workspaceId, jobId, userId },
      "job_timer_start",
      async (locked, context) => {
        const action =
          locked.status === "open"
            ? "start"
            : locked.status === "on_hold"
              ? "resume"
              : null;
        if (action) {
          await moveServiceJob(context, { job: locked, action, userId });
        }
        return null;
      },
    );
  }
  return null;
}

/** Stops the caller's own timer on the job. */
export async function stopJobTimer(call: JobCall): Promise<null> {
  const job = await loadServiceJob(db, call.workspaceId, call.jobId);
  const { running } = await workedTime(db, job.taskId);
  const own = running.find((entry) => entry.userId === call.userId);
  if (!own) {
    throw new HTTPException(409, {
      message: "You have no timer running on this job",
    });
  }
  await stopTimeEntry({
    timeEntryId: own.id,
    userId: call.userId,
    mayChangeOthers: async () => false,
  });
  return null;
}
