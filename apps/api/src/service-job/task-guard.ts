import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type db from "../database";
import { serviceJobTable, taskTable } from "../database/schema";

// A task that carries a service job carries its parts, its time and what the
// customer was told. It goes to the trash only after its job was cancelled.
// The trash modules import this file; keep it free of other imports.

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Job = { id: string; number: string; status: string };

const busy = (job: Job) =>
  new HTTPException(409, {
    message: `Service job ${job.number} is being changed right now. Try again.`,
  });

/**
 * Locks the jobs and answers those that must stay. One somebody else is
 * changing right now is refused instead of waited for: that change may be
 * waiting for the task.
 */
async function held(
  tx: Transaction,
  jobs: readonly Job[],
  statuses: readonly string[],
): Promise<Job | undefined> {
  if (jobs.length === 0) return undefined;
  const locked = await tx
    .select({
      id: serviceJobTable.id,
      number: serviceJobTable.number,
      status: serviceJobTable.status,
    })
    .from(serviceJobTable)
    .where(
      inArray(
        serviceJobTable.id,
        jobs.map((job) => job.id),
      ),
    )
    .for("update", { skipLocked: true });
  const free = new Set(locked.map((job) => job.id));
  const waiting = jobs.find((job) => !free.has(job.id));
  if (waiting) throw busy(waiting);
  return locked.find((job) => statuses.includes(job.status));
}

const select = {
  id: serviceJobTable.id,
  number: serviceJobTable.number,
  status: serviceJobTable.status,
};

/** 409 when one of the tasks is the card of a job that was not cancelled. */
export async function assertTasksFreeOfJobs(
  tx: Transaction,
  taskIds: readonly string[],
): Promise<void> {
  if (taskIds.length === 0) return;
  const job = await held(
    tx,
    await tx
      .select(select)
      .from(serviceJobTable)
      .where(
        and(
          inArray(serviceJobTable.taskId, [...taskIds]),
          ne(serviceJobTable.status, "cancelled"),
        ),
      ),
    ["open", "in_progress", "on_hold", "completed"],
  );
  if (!job) return;
  throw new HTTPException(409, {
    message:
      job.status === "completed"
        ? `This task belongs to service job ${job.number}, which is finished. Its parts, time and record stay with the task.`
        : `This task belongs to service job ${job.number}. Cancel or delete the job first.`,
  });
}

/**
 * 409 while a job of the project is being worked on. Open and finished jobs
 * may go to the trash with their project, and come back with it.
 */
export async function assertProjectFreeOfJobs(
  tx: Transaction,
  projectId: string,
): Promise<void> {
  const job = await held(
    tx,
    await tx
      .select(select)
      .from(serviceJobTable)
      .innerJoin(taskTable, eq(taskTable.id, serviceJobTable.taskId))
      .where(
        and(
          eq(taskTable.projectId, projectId),
          isNull(taskTable.deletedAt),
          inArray(serviceJobTable.status, ["in_progress", "on_hold"]),
        ),
      ),
    ["in_progress", "on_hold"],
  );
  if (!job) return;
  throw new HTTPException(409, {
    message: `Service job ${job.number} in this project is being worked on. Finish or cancel it first.`,
  });
}
