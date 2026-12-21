import { compareDecimal } from "@margaya/apps";
import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { assertCustomerParts, loadCustomer } from "../customer/service";
import {
  type ServiceBillingMethod,
  type ServiceCoverage,
  type ServiceWorkSite,
  serviceJobTable,
  taskTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { diffFields } from "../record-event";
import { removeRecordData } from "../service/platform";
import { SERVICE_EVENTS, SERVICE_JOB_RECORD_TYPE } from "../service/types";
import {
  pastContractProblem,
  relinkedContract,
} from "../service-contract/jobs";
import { unitLabel } from "../service-unit/service";
import { revokeShareLinks } from "../share-link/service";
import { assertTaskUnlocked } from "../task-approval/guards";
import { stopTaskTimers } from "../time-entry/stop-task-timers";
import {
  assertPreflight,
  canTransition,
  type PostingProblem,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  acknowledgeInHistory,
  assertOpen,
  type JobCall,
  jobHistory,
  onJob,
} from "./action";
import { issuePendingParts, returnClosedParts } from "./close-stock";
import {
  announceJob,
  dueDateOf,
  jobConflict,
  loadJobUnit,
  moveServiceJob,
  type ServiceJobRow,
} from "./service";
import { assertSignedNameKept, clearSignature, signatureOf } from "./signature";
import { isEstimateFixed, isOpenJob, serviceJobMachine } from "./status";
import { stockOnJob } from "./used";
import { isTouched, standingInvoice, workedTime } from "./work";

// The buttons of a job, and the fields a person types.

type Acknowledged = { acknowledgedWarnings?: readonly string[] };

const clean = (value: string | null | undefined) => value?.trim() || null;

/** Start, hold and resume. */
export function moveJob(
  call: JobCall & {
    action: "start" | "hold" | "resume";
    /** Why it waits; for hold. */
    reason?: string | null;
  },
): Promise<null> {
  return onJob(call, `job_${call.action}`, async (job, context) => {
    await moveServiceJob(context, { ...call, job });
    return null;
  });
}

function assertAllowed(
  action: keyof typeof serviceJobMachine.actions,
  job: ServiceJobRow,
) {
  if (!canTransition(serviceJobMachine, job.status, action)) {
    throw jobConflict(job, action);
  }
}

/** Finishes the job: needs a resolution, stops the timers still running. */
export function completeJob(
  call: JobCall &
    Acknowledged & {
      findings?: string | null;
      resolution?: string | null;
      signedByName?: string | null;
    },
): Promise<null> {
  return onJob(call, "job_complete", async (locked, context) => {
    assertAllowed("complete", locked);
    const { tx, afterCommit } = context;
    // Left empty keeps the name the customer signed with.
    const receivedBy = clean(call.signedByName);
    if (receivedBy) {
      await assertSignedNameKept(tx, locked, receivedBy, "complete");
    }
    const nameKept = !receivedBy && (await signatureOf(tx, locked.id)) !== null;
    const job = {
      ...locked,
      findings:
        call.findings === undefined ? locked.findings : clean(call.findings),
      resolution:
        call.resolution === undefined
          ? locked.resolution
          : clean(call.resolution),
    };
    const { running } = await workedTime(tx, job.taskId);
    const problems: PostingProblem[] = [];
    if (!job.resolution) {
      problems.push({
        code: "no_resolution",
        severity: "block",
        message: "Write what was done before you finish the job",
      });
    }
    if (running.length > 0) {
      problems.push({
        code: "timer_running",
        severity: "warn",
        message: `${running.length} timers still run on this job. They will be stopped.`,
        values: { count: running.length },
      });
    }
    if (job.estimateStatus === "sent") {
      problems.push({
        code: "estimate_open",
        severity: "warn",
        message: "The customer has not answered the estimate yet",
      });
    }
    const pastContract = await pastContractProblem(tx, job);
    if (pastContract) problems.push(pastContract);
    const { acknowledged } = assertPreflight(
      problems,
      call.acknowledgedWarnings,
    );
    // Past what the contract includes and accepted: the customer pays.
    const overContract = pastContract !== null;
    await tx
      .update(serviceJobTable)
      .set({
        findings: job.findings,
        resolution: job.resolution,
        ...(call.signedByName === undefined || nameKept
          ? {}
          : { signedByName: receivedBy }),
        ...(overContract ? { coverage: "billable", contractId: null } : {}),
      })
      .where(eq(serviceJobTable.id, job.id));
    if (overContract) {
      await jobHistory(context, job, call.userId, "over_contract", {
        contract: pastContract.values?.contract ?? null,
      });
    }
    const issued = await issuePendingParts(
      context,
      job,
      call.userId,
      call.acknowledgedWarnings,
    );
    if (issued.length > 0) {
      await jobHistory(context, job, call.userId, "parts_issued", {
        document: issued.join(", "),
      });
    }
    await moveServiceJob(context, {
      job,
      action: "complete",
      userId: call.userId,
    });
    await acknowledgeInHistory(context, job, call.userId, acknowledged);
    if (running.length > 0) {
      afterCommit(() => stopTaskTimers([job.taskId], call.userId));
    }
    return null;
  });
}

export function reopenJob(
  call: JobCall & { reason?: string | null },
): Promise<null> {
  return onJob(call, "job_reopen", async (job, context) => {
    assertAllowed("reopen", job);
    const invoice = await standingInvoice(context.tx, job);
    if (invoice) throw invoiced(job, "reopen", invoice.number);
    // They signed for the finished work, which changes now.
    await clearSignature(context, job, call.userId);
    const returned = await returnClosedParts(context, job, call.userId);
    if (returned.length > 0) {
      await jobHistory(context, job, call.userId, "parts_returned", {
        document: returned.join(", "),
      });
    }
    await moveServiceJob(context, {
      job,
      action: "reopen",
      userId: call.userId,
      reason: call.reason,
    });
    return null;
  });
}

const invoiced = (job: ServiceJobRow, action: string, number: string) =>
  jobConflict(
    job,
    action,
    `Invoice ${number} bills this job. Delete or void it first.`,
  );

export function cancelJob(
  call: JobCall & Acknowledged & { reason?: string | null },
): Promise<null> {
  return onJob(call, "job_cancel", async (job, context) => {
    assertAllowed("cancel", job);
    const { tx, afterCommit } = context;
    const [held, time] = await Promise.all([
      stockOnJob(tx, job.workspaceId, job.id),
      workedTime(tx, job.taskId),
    ]);
    const problems: PostingProblem[] = [];
    if (held.length > 0) {
      problems.push({
        code: "parts_on_job",
        severity: "block",
        message:
          "Parts from stock are still on this job. Bring them back first.",
      });
    }
    if (time.seconds > 0 || time.running.length > 0) {
      problems.push({
        code: "time_logged",
        severity: "warn",
        message: "Time was logged on this job. It stays on the task.",
      });
    }
    const { acknowledged } = assertPreflight(
      problems,
      call.acknowledgedWarnings,
    );
    await moveServiceJob(context, {
      job,
      action: "cancel",
      userId: call.userId,
      reason: call.reason,
    });
    await acknowledgeInHistory(context, job, call.userId, acknowledged);
    await revokeShareLinks(context, {
      workspaceId: job.workspaceId,
      userId: call.userId,
      recordType: SERVICE_JOB_RECORD_TYPE,
      recordId: job.id,
    });
    if (time.running.length > 0) {
      afterCommit(() => stopTaskTimers([job.taskId], call.userId));
    }
    return null;
  });
}

/** Only a job nothing happened on; a worked one is cancelled instead. */
export function deleteJob(call: JobCall): Promise<{ taskId: string }> {
  return onJob(call, "job_delete", async (job, context) => {
    const { tx } = context;
    if (job.status !== "open" && job.status !== "cancelled") {
      throw jobConflict(job, "delete");
    }
    if (await isTouched(tx, job)) {
      throw jobConflict(
        job,
        "delete",
        "This job has work, parts, visits, an estimate or an invoice on it. Cancel it instead.",
      );
    }
    await revokeShareLinks(context, {
      workspaceId: job.workspaceId,
      userId: call.userId,
      recordType: SERVICE_JOB_RECORD_TYPE,
      recordId: job.id,
    });
    await removeRecordData(tx, {
      workspaceId: job.workspaceId,
      recordType: SERVICE_JOB_RECORD_TYPE,
      recordId: job.id,
    });
    // Read before the row goes: the event names the customer.
    await announceJob(context, job, SERVICE_EVENTS.jobDeleted, call.userId);
    await tx.delete(serviceJobTable).where(eq(serviceJobTable.id, job.id));
    await jobHistory(context, job, call.userId, "deleted", {
      number: job.number,
    });
    return { taskId: job.taskId };
  });
}

export type JobPatch = {
  title?: string;
  dueDate?: string | null;
  contactId?: string | null;
  customerSiteId?: string | null;
  unitId?: string | null;
  coverage?: ServiceCoverage;
  coverageReason?: string | null;
  workSite?: ServiceWorkSite;
  billing?: ServiceBillingMethod;
  billRate?: string | null;
  fixedPrice?: string | null;
  customerReference?: string | null;
  problem?: string | null;
  findings?: string | null;
  resolution?: string | null;
  customerMessage?: string | null;
  signedByName?: string | null;
};

/** What the customer agreed to with the estimate. */
const AGREED = ["coverage", "billing", "billRate", "fixedPrice"] as const;
/** Still useful after the work is done. */
const AFTERWARDS: readonly string[] = [
  "customerMessage",
  "customerReference",
  "signedByName",
];
/** Amounts: the history says that they changed, never to what. */
const AMOUNTS = ["billRate", "fixedPrice"] as const;

export function updateJob(call: JobCall & { patch: JobPatch }): Promise<null> {
  return onJob(call, "job_update", async (job, context) => {
    const { tx } = context;
    const { title, dueDate, coverageReason, ...patch } = call.patch;
    for (const key of AMOUNTS) {
      const [old, value] = [job[key], patch[key]];
      // "85" and the "85.000000" of the database are one rate.
      if (old && value && compareDecimal(old, value) === 0) delete patch[key];
    }
    const keys = Object.keys(call.patch).filter(
      (key) => call.patch[key as keyof JobPatch] !== undefined,
    );
    if (!isOpenJob(job.status)) {
      const late = keys.filter((key) => !AFTERWARDS.includes(key));
      const terms = late.every((key) =>
        ([...AGREED, "coverageReason"] as readonly string[]).includes(key),
      );
      if (job.status === "cancelled" || !terms) assertOpen(job, "update");
      // What the customer pays can be settled until it is billed.
      const invoice = late.length > 0 ? await standingInvoice(tx, job) : null;
      if (invoice) throw invoiced(job, "update", invoice.number);
    }
    if (patch.signedByName !== undefined) {
      await assertSignedNameKept(tx, job, clean(patch.signedByName), "update");
    }
    if (isEstimateFixed(job.estimateStatus)) {
      const locked = AGREED.some(
        (key) =>
          patch[key] !== undefined &&
          job[key] !== null &&
          patch[key] !== job[key],
      );
      if (locked) {
        throw jobConflict(
          job,
          "update",
          "The customer has the estimate with these terms. Take it back before you change them.",
        );
      }
    }
    if (patch.contactId || patch.customerSiteId) {
      await assertCustomerParts(
        tx,
        await loadCustomer(tx, job.workspaceId, job.customerId),
        { contactId: patch.contactId, shipToId: patch.customerSiteId },
      );
    }
    const next = {
      ...patch,
      ...Object.fromEntries(
        (
          [
            "customerReference",
            "problem",
            "findings",
            "resolution",
            "customerMessage",
            "signedByName",
          ] as const
        ).flatMap((key) =>
          patch[key] === undefined ? [] : [[key, clean(patch[key])]],
        ),
      ),
    };
    const changes = diffFields(
      job,
      next,
      Object.keys(next).filter(
        (key) => next[key as keyof typeof next] !== undefined,
      ),
    );
    if (changes.unitId && patch.unitId) {
      const unit = await loadJobUnit(
        tx,
        job.workspaceId,
        job.customerId,
        patch.unitId,
      );
      changes.unitId = { from: null, to: unitLabel(unit) };
    }
    if (changes.coverage && !clean(coverageReason)) {
      throw new HTTPException(400, {
        message: "coverageReason: say why the coverage changes",
      });
    }
    // The contract follows the coverage, the unit and the address.
    const relinked = await relinkedContract(
      tx,
      job,
      next,
      await workspaceToday(job.workspaceId, tx),
    );
    const contractPatch =
      relinked !== undefined && (relinked?.id ?? null) !== job.contractId
        ? { contractId: relinked?.id ?? null }
        : {};
    if ("contractId" in contractPatch) {
      changes.contract = { from: null, to: relinked?.number ?? null };
    }
    const amountsChanged = AMOUNTS.filter((key) => changes[key]);
    for (const key of amountsChanged) delete changes[key];
    // An address and a contact are ids: the history only says they changed.
    for (const key of ["contactId", "customerSiteId"] as const) {
      if (changes[key]) changes[key] = { from: null, to: null };
    }
    if (Object.keys(changes).length > 0 || amountsChanged.length > 0) {
      await tx
        .update(serviceJobTable)
        .set({ ...next, ...contractPatch, updatedBy: call.userId })
        .where(eq(serviceJobTable.id, job.id));
    }
    await updateCard(context, job, call.userId, { title, dueDate }, changes);
    if (Object.keys(changes).length === 0 && amountsChanged.length === 0) {
      return null;
    }
    await jobHistory(context, job, call.userId, "updated", {
      ...changes,
      ...(changes.coverage ? { reason: clean(coverageReason) } : {}),
      ...(amountsChanged.length > 0 ? { prices: "changed" } : {}),
    });
    await announceJob(context, job, null, call.userId);
    return null;
  });
}

/** The title and the due day belong to the job's task. */
async function updateCard(
  {
    tx,
    afterCommit,
  }: Parameters<typeof jobHistory>[0] & {
    afterCommit: (step: () => unknown) => void;
  },
  job: ServiceJobRow,
  userId: string,
  wanted: { title?: string; dueDate?: string | null },
  changes: Record<string, unknown>,
) {
  if (wanted.title === undefined && wanted.dueDate === undefined) return;
  const [task] = await tx
    .select({ title: taskTable.title, dueDate: taskTable.dueDate })
    .from(taskTable)
    .where(eq(taskTable.id, job.taskId))
    .for("update");
  if (!task) return;
  const title = wanted.title?.trim() || task.title;
  const dueDate =
    wanted.dueDate === undefined
      ? task.dueDate
      : await dueDateOf(tx, job.workspaceId, wanted.dueDate);
  const moved = dueDate?.getTime() !== task.dueDate?.getTime();
  if (title === task.title && !moved) return;
  await assertTaskUnlocked(job.taskId, tx);
  await tx
    .update(taskTable)
    .set({ title, dueDate })
    .where(eq(taskTable.id, job.taskId));
  if (title !== task.title) changes.title = { from: task.title, to: title };
  if (moved) changes.dueDate = { from: null, to: wanted.dueDate ?? null };
  afterCommit(() =>
    publishEvent("task-relation.refresh", {
      projectId: job.projectId,
      userId,
    }),
  );
}

/** What was found and done, as the technician writes it. */
export function writeWork(
  call: JobCall & { findings?: string | null; resolution?: string | null },
): Promise<null> {
  const { findings, resolution } = call;
  return updateJob({ ...call, patch: { findings, resolution } });
}
