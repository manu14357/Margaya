import { and, eq, gt, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { loadCustomer } from "../customer/service";
import {
  customerContactTable,
  type ServiceLineKind,
  serviceJobTable,
  serviceUnitTable,
  shareLinkTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { type SalesTotals, salesLineAmount, salesTotals } from "../sales/money";
import { loadServiceSettings } from "../service/settings";
import { SERVICE_EVENTS, SERVICE_JOB_RECORD_TYPE } from "../service/types";
import { createShareLink, revokeShareLinks } from "../share-link/service";
import { assertPreflight, type PostingContext } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { assertOpen, type JobCall, jobHistory, onJob } from "./action";
import { loadJobLines, NO_ANSWER } from "./lines";
import { announceJob, jobConflict, type ServiceJobRow } from "./service";
import { isEstimateFixed } from "./status";

// The estimate of a job: sent once from a snapshot, answered once by the
// customer's link or written down by somebody here, and taken back to a
// draft before it changes. The lines and prices of the job can't move while
// the customer has it.

/** What the customer was sent. It holds prices: never a client's as it is. */
export type EstimateSnapshot = {
  version: 1;
  number: string;
  currency: string;
  date: string;
  customer: { name: string; number: string };
  contact: string | null;
  customerReference: string | null;
  unit: { name: string; serialNumber: string | null } | null;
  problem: string | null;
  findings: string | null;
  /** One price for the whole job, or hours and parts as they come. */
  billing: ServiceJobRow["billing"];
  terms: string | null;
  taxPercent: string;
  lines: {
    kind: ServiceLineKind;
    description: string;
    quantity: string;
    unitPrice: string;
    amount: string;
  }[];
} & SalesTotals;

export const estimateOf = (
  job: Pick<ServiceJobRow, "estimateSnapshot">,
): EstimateSnapshot | null =>
  job.estimateSnapshot as unknown as EstimateSnapshot | null;

/** The estimate as it stands now. */
export async function buildEstimate(
  executor: Executor,
  job: ServiceJobRow,
): Promise<EstimateSnapshot> {
  const [customer, settings, lines, [contact], [unit], date] =
    await Promise.all([
      loadCustomer(executor, job.workspaceId, job.customerId),
      loadServiceSettings(executor, job.workspaceId),
      loadJobLines(executor, job.id, "estimate"),
      job.contactId
        ? executor
            .select({ name: customerContactTable.name })
            .from(customerContactTable)
            .where(eq(customerContactTable.id, job.contactId))
        : [],
      job.unitId
        ? executor
            .select({
              name: serviceUnitTable.name,
              serialNumber: serviceUnitTable.serialNumber,
            })
            .from(serviceUnitTable)
            .where(eq(serviceUnitTable.id, job.unitId))
        : [],
      workspaceToday(job.workspaceId, executor),
    ]);
  return {
    version: 1,
    number: job.number,
    currency: job.currency,
    date,
    customer: { name: customer.name, number: customer.number },
    contact: contact?.name ?? null,
    customerReference: job.customerReference,
    unit: unit ?? null,
    problem: job.problem,
    findings: job.findings,
    billing: job.billing,
    terms: settings.estimateTerms,
    taxPercent: customer.taxPercent,
    ...salesTotals(lines, customer.taxPercent, job.currency),
    lines: lines.map((line) => ({
      kind: line.kind,
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      amount: salesLineAmount(line, job.currency),
    })),
  };
}

/** The customer's old link must not open a new version. */
async function revokeEstimateLinks(
  context: PostingContext,
  job: ServiceJobRow,
  userId: string | null,
) {
  const links = await context.tx
    .select({ id: shareLinkTable.id })
    .from(shareLinkTable)
    .where(
      and(
        eq(shareLinkTable.workspaceId, job.workspaceId),
        eq(shareLinkTable.recordType, SERVICE_JOB_RECORD_TYPE),
        eq(shareLinkTable.recordId, job.id),
        eq(shareLinkTable.kind, "service_estimate"),
        isNull(shareLinkTable.revokedAt),
        gt(shareLinkTable.expiresAt, new Date()),
      ),
    );
  for (const { id } of links) {
    await revokeShareLinks(context, {
      workspaceId: job.workspaceId,
      userId,
      recordType: SERVICE_JOB_RECORD_TYPE,
      recordId: job.id,
      linkId: id,
    });
  }
}

const AGAIN_WITHIN_MS = 2 * 60 * 1000;

/**
 * Fixes the estimate as sent and makes the customer's link. Sending one that
 * is out already makes a new link and turns the old one off. The link is in
 * the answer and can't be read again, so the call takes no idempotency key;
 * sending twice within two minutes asks first.
 */
export function sendEstimate(
  call: Omit<JobCall, "idempotencyKey"> & {
    recipient?: { name?: string | null; email?: string | null };
    expiresInDays?: number;
    acknowledgedWarnings?: readonly string[];
  },
): Promise<{ url: string; expiresAt: Date; estimate: EstimateSnapshot }> {
  return onJob(call, "estimate_send", async (job, context) => {
    const { tx } = context;
    assertOpen(job, "send_estimate");
    if (job.estimateStatus === "approved") {
      throw jobConflict(
        job,
        "send_estimate",
        "The customer approved this estimate already",
      );
    }
    const resend = job.estimateStatus === "sent";
    const now = new Date();
    if (
      resend &&
      job.estimateSentAt &&
      now.getTime() - job.estimateSentAt.getTime() < AGAIN_WITHIN_MS
    ) {
      assertPreflight(
        [
          {
            code: "recently_sent",
            severity: "warn",
            message:
              "This estimate was sent a moment ago. Sending again turns the first link off.",
          },
        ],
        call.acknowledgedWarnings,
      );
    }
    const estimate =
      (resend ? estimateOf(job) : null) ?? (await buildEstimate(tx, job));
    if (estimate.lines.length === 0) {
      throw new HTTPException(422, {
        message: "Add a line to the estimate before you send it",
      });
    }
    await revokeEstimateLinks(context, job, call.userId);
    const { url, expiresAt } = await createShareLink(context, {
      workspaceId: job.workspaceId,
      userId: call.userId,
      kind: "service_estimate",
      recordType: SERVICE_JOB_RECORD_TYPE,
      recordId: job.id,
      recipientName: call.recipient?.name,
      recipientEmail: call.recipient?.email,
      expiresInDays: call.expiresInDays,
    });
    await tx
      .update(serviceJobTable)
      .set({
        estimateStatus: "sent",
        ...NO_ANSWER,
        estimateSnapshot: estimate,
        estimateSentAt: now,
        updatedBy: call.userId,
      })
      .where(eq(serviceJobTable.id, job.id));
    await jobHistory(context, job, call.userId, "estimate_sent");
    await announceJob(context, job, null, call.userId);
    return { url, expiresAt, estimate };
  });
}

export type EstimateAnswer = {
  answer: "approved" | "declined";
  name: string;
  email?: string | null;
  note?: string | null;
};

/**
 * Writes the answer on a locked job; 409 for a second one. Approving a job
 * with one price fixes that price, before tax.
 */
export async function writeAnswer(
  context: PostingContext,
  job: ServiceJobRow,
  input: EstimateAnswer & {
    /** Who wrote it down here; null when the customer answered by link. */
    userId: string | null;
  },
): Promise<null> {
  const { tx } = context;
  assertOpen(job, "answer_estimate");
  const estimate = estimateOf(job);
  if (job.estimateStatus !== "sent" || !estimate) {
    throw jobConflict(
      job,
      "answer_estimate",
      isEstimateFixed(job.estimateStatus) || job.estimateStatus === "declined"
        ? "This estimate was answered already"
        : "This estimate is not with the customer",
    );
  }
  const name = input.name.trim();
  await tx
    .update(serviceJobTable)
    .set({
      estimateStatus: input.answer,
      estimateAnsweredAt: new Date(),
      estimateAnsweredByName: name,
      estimateAnsweredByEmail: input.email?.trim() || null,
      estimateAnswerNote: input.note?.trim() || null,
      estimateRecordedBy: input.userId,
      ...(input.answer === "approved" && estimate.billing === "fixed"
        ? { fixedPrice: estimate.subtotal }
        : {}),
      ...(input.userId ? { updatedBy: input.userId } : {}),
    })
    .where(eq(serviceJobTable.id, job.id));
  await jobHistory(context, job, input.userId, `estimate_${input.answer}`, {
    name,
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
  });
  await announceJob(
    context,
    job,
    SERVICE_EVENTS.estimateAnswered,
    input.userId,
    { estimate: { old: "sent", new: input.answer } },
  );
  return null;
}

/** The customer answered by phone or mail; somebody here writes it down. */
export function recordAnswer(call: JobCall & EstimateAnswer): Promise<null> {
  return onJob(call, "estimate_answer", (job, context) =>
    writeAnswer(context, job, call),
  );
}

/** Back to a draft that can change; the customer's link stops working. */
export function reviseEstimate(call: JobCall): Promise<null> {
  return onJob(call, "estimate_revise", async (job, context) => {
    assertOpen(job, "revise_estimate");
    if (!isEstimateFixed(job.estimateStatus)) {
      throw jobConflict(
        job,
        "revise_estimate",
        "This estimate can be changed already",
      );
    }
    await context.tx
      .update(serviceJobTable)
      .set({ estimateStatus: "draft", ...NO_ANSWER, updatedBy: call.userId })
      .where(eq(serviceJobTable.id, job.id));
    await revokeEstimateLinks(context, job, call.userId);
    await jobHistory(context, job, call.userId, "estimate_revised", {
      estimate: { from: job.estimateStatus, to: "draft" },
    });
    await announceJob(context, job, null, call.userId);
    return null;
  });
}
