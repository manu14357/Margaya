import { addDecimal, compareDecimal } from "@margaya/apps";
import { HTTPException } from "hono/http-exception";
import { pdfTranslator } from "../pdf/text";
import { createDraftInvoice } from "../sales-invoice/service";
import { contractBills } from "../service-contract/jobs";
import { type JobCall, jobHistory, onJob } from "./action";
import { loadJobLines } from "./lines";
import { announceJob, jobConflict } from "./service";
import { hoursOf, workedTime } from "./work";

// A finished job becomes a draft invoice: its hours at the job's rate with
// the parts and charges used, or its one price. The invoice's own folder
// keeps it from there.

export function invoiceJob(
  call: Omit<JobCall, "idempotencyKey"> & {
    idempotencyKey?: string | null;
    /** Left out: the billable hours on the job. */
    hours?: string;
    /** Of the words on the invoice's lines. */
    locale: string;
  },
): Promise<{ invoiceId: string; number: string }> {
  return onJob(call, "job_invoice", async (job, context) => {
    const { tx } = context;
    if (job.status !== "completed") {
      throw jobConflict(job, "invoice", "Finish the job before you bill it");
    }
    const billed =
      job.coverage === "billable" ||
      (job.coverage === "contract" && (await contractBills(tx, job)));
    if (!billed) {
      throw new HTTPException(422, {
        message:
          "The customer doesn't pay for this job: it is covered. Change its coverage first.",
      });
    }
    const t = pdfTranslator(call.locale);
    const values = { number: job.number };
    const lines: Parameters<typeof createDraftInvoice>[1]["lines"][number][] =
      [];
    if (job.billing === "fixed") {
      if (!job.fixedPrice) {
        throw new HTTPException(422, {
          message: "Set the price of this job before you bill it",
        });
      }
      lines.push({
        description: t("service:jobs.invoice.fixedLine", values),
        quantity: "1",
        unitPrice: job.fixedPrice,
      });
    } else {
      const hours =
        call.hours ??
        hoursOf((await workedTime(tx, job.taskId)).billableSeconds);
      if (compareDecimal(hours, "0") > 0) {
        if (!job.billRate) {
          throw new HTTPException(422, {
            message: "Set the hourly rate of this job before you bill it",
          });
        }
        lines.push({
          description: t("service:jobs.invoice.labourLine", values),
          quantity: addDecimal(hours, "0"),
          unitPrice: job.billRate,
        });
      }
      for (const line of await loadJobLines(tx, job.id, "used")) {
        if (compareDecimal(line.quantity, "0") <= 0) continue;
        lines.push({
          itemId: line.itemId,
          description: line.description,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
        });
      }
    }
    if (lines.length === 0) {
      throw new HTTPException(422, {
        message: "There is nothing to bill: no hours, parts or charges",
      });
    }
    const invoice = await createDraftInvoice(context, {
      workspaceId: job.workspaceId,
      userId: call.userId,
      customerId: job.customerId,
      serviceJobId: job.id,
      customerPo: job.customerReference,
      currency: job.currency,
      lines,
    });
    await jobHistory(context, job, call.userId, "invoiced", {
      invoice: invoice.number,
    });
    await announceJob(context, job, null, call.userId);
    return { invoiceId: invoice.id, number: invoice.number };
  });
}
