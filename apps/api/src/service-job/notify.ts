import { eq } from "drizzle-orm";
import db from "../database";
import {
  customerTable,
  serviceJobTable,
  taskAssigneeTable,
  taskTable,
} from "../database/schema";
import { notifySystem } from "../notification/system";
import type { ServiceEvent } from "../service/types";
import { memberIdsWith } from "../utils/member-ids-with";
import type { PostingContext } from "../utils/posting";
import type { ServiceJobRow } from "./service";

export const JOB_ASSIGNED_TYPE = "service_job_assigned";
export const ESTIMATE_ANSWERED_TYPE = "service_estimate_answered";

/** After the commit: tells the person where they go and when. */
export function announceVisit(
  context: PostingContext,
  input: {
    job: ServiceJobRow;
    userId: string;
    day: string;
    /** Who planned it; nobody is told of their own planning. */
    actorId: string;
  },
): void {
  const { job, userId, day, actorId } = input;
  if (userId === actorId) return;
  context.afterCommit(async () => {
    const [about] = await db
      .select({ title: taskTable.title, customer: customerTable.name })
      .from(taskTable)
      .innerJoin(customerTable, eq(customerTable.id, job.customerId))
      .where(eq(taskTable.id, job.taskId))
      .limit(1);
    await notifySystem({
      userId,
      type: JOB_ASSIGNED_TYPE,
      // English fallbacks for email and digests; the web renders the type.
      title: `You are planned for ${job.number} on ${day}`,
      content: about ? `${about.customer}: ${about.title}` : null,
      eventData: {
        workspaceId: job.workspaceId,
        projectId: job.projectId,
        serviceJobId: job.id,
        jobNumber: job.number,
        day,
        customerName: about?.customer ?? "",
      },
      // The job's own task, so whoever can't see it gets nothing.
      resourceId: job.taskId,
      resourceType: "task",
      actorId,
    });
  });
}

/**
 * The customer answered the estimate: tells who made the job and who is on
 * its task. An answer somebody here wrote down is no news to them.
 */
export async function notifyEstimateAnswered(data: ServiceEvent) {
  const answer = data.changes?.estimate?.new;
  if (data.userId || !data.taskId || !answer) return;
  const [[job], people, readers] = await Promise.all([
    db
      .select({
        createdBy: serviceJobTable.createdBy,
        answeredBy: serviceJobTable.estimateAnsweredByName,
      })
      .from(serviceJobTable)
      .where(eq(serviceJobTable.id, data.record.id))
      .limit(1),
    db
      .select({ userId: taskAssigneeTable.userId })
      .from(taskAssigneeTable)
      .where(eq(taskAssigneeTable.taskId, data.taskId)),
    memberIdsWith(data.workspaceId, { service_job: ["read"] }),
  ]);
  if (!job) return;
  const told = new Set(
    [job.createdBy, ...people.map(({ userId }) => userId)].filter(
      (userId): userId is string => !!userId && readers.includes(userId),
    ),
  );
  for (const userId of told) {
    await notifySystem({
      userId,
      type: ESTIMATE_ANSWERED_TYPE,
      title: `The estimate of ${data.record.number} was ${answer}`,
      content: `${job.answeredBy ?? "The customer"} answered the estimate.`,
      eventData: {
        workspaceId: data.workspaceId,
        projectId: data.projectId ?? null,
        serviceJobId: data.record.id,
        jobNumber: data.record.number,
        answer,
        answeredBy: job.answeredBy ?? data.customer?.name ?? "",
      },
      // The job's own task, so whoever can't see it gets nothing.
      resourceId: data.taskId,
      resourceType: "task",
      actorId: null,
    });
  }
}
