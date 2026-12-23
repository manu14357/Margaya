import { hideStock } from "../inventory/hidden-stock";
import { recordEvent } from "../service/platform";
import { SERVICE_JOB_RECORD_TYPE } from "../service/types";
import {
  acknowledgementChanges,
  type PostingContext,
  type PostingProblem,
  withSafePosting,
} from "../utils/posting";
import { jobConflict, lockServiceJob, type ServiceJobRow } from "./service";
import { isOpenJob } from "./status";

// Every change of one job runs through `onJob`: one transaction, the job's
// row locked first, its state read under that lock. Of two people doing the
// same thing at once one wins and the other gets a 409.

export type JobCall = {
  workspaceId: string;
  userId: string;
  jobId: string;
  idempotencyKey?: string | null;
};

export async function onJob<Result>(
  /** Without a user: the customer, by link. */
  call: Omit<JobCall, "userId"> & { userId: string | null },
  scope: string,
  run: (job: ServiceJobRow, context: PostingContext) => Promise<Result>,
): Promise<Result> {
  const { result } = await withSafePosting(
    {
      workspaceId: call.workspaceId,
      userId: call.userId,
      scope: `service.${scope}`,
      recordType: SERVICE_JOB_RECORD_TYPE,
      recordId: call.jobId,
      idempotencyKey: call.idempotencyKey,
      lock: (tx) => lockServiceJob({ tx }, call.workspaceId, call.jobId),
    },
    run,
  );
  return result;
}

/** 409 unless the job is not finished yet. */
export function assertOpen(job: ServiceJobRow, action: string) {
  if (!isOpenJob(job.status)) throw jobConflict(job, action);
}

/** One line in the job's history. Never an amount: everyone reads it. */
export function jobHistory(
  { tx }: Pick<PostingContext, "tx">,
  job: Pick<ServiceJobRow, "id" | "workspaceId">,
  userId: string | null,
  action: string,
  changes: Record<string, unknown> | null = null,
) {
  return recordEvent(tx, {
    workspaceId: job.workspaceId,
    recordType: SERVICE_JOB_RECORD_TYPE,
    recordId: job.id,
    action,
    actorId: userId,
    changes,
  });
}

/** Keeps the warnings somebody accepted in the job's history. */
export async function acknowledgeInHistory(
  context: Pick<PostingContext, "tx">,
  job: Pick<ServiceJobRow, "id" | "workspaceId">,
  userId: string | null,
  acknowledged: PostingProblem[],
) {
  if (acknowledged.length === 0) return;
  await jobHistory(
    context,
    job,
    userId,
    "warnings_acknowledged",
    acknowledgementChanges(hideStock(acknowledged)),
  );
}
