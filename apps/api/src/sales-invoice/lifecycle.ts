import { compareDecimal } from "@margaya/apps";
import { and, eq } from "drizzle-orm";
import { releaseBilledCosts } from "../costing/billing";
import { postalAddresses } from "../customer/service";
import {
  customerTable,
  postingKeyTable,
  type salesInvoiceTable,
} from "../database/schema";
import { salesTotals } from "../sales/money";
import { publishSalesEvent } from "../sales/platform";
import {
  SALES_EVENTS,
  SALES_INVOICE_RECORD_TYPE,
  type SalesEventName,
} from "../sales/types";
import {
  acknowledgementChanges,
  assertPreflight,
  type PostingContext,
  type PostingProblem,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  type InvoiceCall,
  type LockedInvoice,
  onInvoice,
  saveInvoice,
  syncOrder,
} from "./action";
import {
  announceInvoice,
  type InvoiceLineRow,
  type InvoiceRow,
  invoiceHistory,
} from "./core";
import { bad } from "./lines";
import { buildSnapshot } from "./snapshot";

// Sending, paying and voiding. Sending fixes what the invoice says; from
// then on only its status moves.

/** After the commit: the number and status, never an amount. */
export async function publishInvoiceEvent(
  context: PostingContext,
  name: SalesEventName,
  before: Pick<InvoiceRow, "status">,
  invoice: InvoiceRow,
  userId: string,
) {
  const [customer] = await context.tx
    .select({
      id: customerTable.id,
      number: customerTable.number,
      name: customerTable.name,
    })
    .from(customerTable)
    .where(eq(customerTable.id, invoice.customerId));
  if (!customer) return;
  context.afterCommit(() =>
    publishSalesEvent(name, {
      workspaceId: invoice.workspaceId,
      userId,
      record: {
        type: SALES_INVOICE_RECORD_TYPE,
        id: invoice.id,
        number: invoice.number,
        status: invoice.status,
      },
      customer,
      changes: { status: { old: before.status, new: invoice.status } },
    }),
  );
}

/** What stands in the way of sending a draft, or needs a second look. */
export function sendProblems(
  invoice: InvoiceRow,
  lines: readonly InvoiceLineRow[],
): PostingProblem[] {
  if (lines.length === 0) {
    return [
      {
        code: "invoice_empty",
        severity: "block",
        message: "The invoice has no lines.",
      },
    ];
  }
  const { total } = salesTotals(lines, invoice.taxPercent, invoice.currency);
  return compareDecimal(total, "0") === 0
    ? [
        {
          code: "invoice_zero",
          severity: "warn",
          message: "The invoice's total is zero.",
        },
      ]
    : [];
}

/** Draft to sent, in the caller's transaction: the text is fixed here. */
export async function fixAndSend(
  context: PostingContext,
  { invoice, lines }: LockedInvoice,
  input: {
    userId: string;
    acknowledgedWarnings?: readonly string[];
    problems?: readonly PostingProblem[];
    set?: Partial<typeof salesInvoiceTable.$inferInsert>;
  },
): Promise<InvoiceRow> {
  const { acknowledged } = assertPreflight(
    [...sendProblems(invoice, lines), ...(input.problems ?? [])],
    input.acknowledgedWarnings,
  );
  if (acknowledged.length > 0) {
    await invoiceHistory(
      context.tx,
      invoice,
      "warnings_acknowledged",
      input.userId,
      acknowledgementChanges(acknowledged),
    );
  }
  const billTo = invoice.billToId
    ? ((
        await postalAddresses(context.tx, invoice.workspaceId, [
          invoice.billToId,
        ])
      ).get(invoice.billToId) ?? null)
    : null;
  return saveInvoice(context, invoice, {
    ...input.set,
    status: "sent",
    sentBy: input.userId,
    sentAt: new Date(),
    billTo,
    snapshot: await buildSnapshot(context.tx, invoice, lines),
    updatedBy: input.userId,
  });
}

const statusChange = (from: string, to: string) => ({ status: { from, to } });

/** Sent by hand: on paper, or through another tool. */
export async function markSent(
  call: InvoiceCall & { acknowledgedWarnings?: readonly string[] },
) {
  const { userId } = call;
  await onInvoice(call, "send", "invoice_send", async (locked, context) => {
    const { invoice } = locked;
    const sent = await fixAndSend(context, locked, call);
    await invoiceHistory(
      context.tx,
      invoice,
      "status_changed",
      userId,
      statusChange("draft", "sent"),
    );
    await publishInvoiceEvent(
      context,
      SALES_EVENTS.invoiceSent,
      invoice,
      sent,
      userId,
    );
    announceInvoice(context, invoice);
  });
}

export async function markPaid(
  call: InvoiceCall & { paidOn?: string; note?: string | null },
) {
  const { userId, workspaceId } = call;
  await onInvoice(call, "pay", "invoice_pay", async ({ invoice }, context) => {
    const today = await workspaceToday(workspaceId, context.tx);
    const paidOn = call.paidOn ?? today;
    if (paidOn > today) bad("paidOn: not a day still to come");
    const paid = await saveInvoice(context, invoice, {
      status: "paid",
      paidOn,
      paidNote: call.note?.trim() || null,
      updatedBy: userId,
    });
    await invoiceHistory(context.tx, invoice, "status_changed", userId, {
      ...statusChange("sent", "paid"),
      paidOn,
    });
    await publishInvoiceEvent(
      context,
      SALES_EVENTS.invoicePaid,
      invoice,
      paid,
      userId,
    );
    announceInvoice(context, invoice);
  });
}

/** Takes a payment marked by mistake back. */
export async function markUnpaid(call: InvoiceCall) {
  const { userId } = call;
  await onInvoice(
    call,
    "unpay",
    "invoice_unpay",
    async ({ invoice }, context) => {
      await saveInvoice(context, invoice, {
        status: "sent",
        paidOn: null,
        paidNote: null,
        updatedBy: userId,
      });
      await invoiceHistory(
        context.tx,
        invoice,
        "status_changed",
        userId,
        statusChange("paid", "sent"),
      );
      announceInvoice(context, invoice);
    },
  );
}

/**
 * The invoice stays, marked void; its order, and the time and expenses a
 * billing run put on it, can be invoiced again.
 */
export async function voidInvoice(call: InvoiceCall & { reason: string }) {
  const { userId, reason } = call;
  await onInvoice(
    call,
    "void",
    "invoice_void",
    async ({ invoice, lines, order }, context) => {
      await syncOrder(context, { order, userId, before: lines, after: [] });
      // Time and expenses a billing run put on it can be billed again.
      await releaseBilledCosts(context.tx, invoice.id);
      const voided = await saveInvoice(context, invoice, {
        status: "voided",
        voidedBy: userId,
        voidedAt: new Date(),
        voidReason: reason,
        updatedBy: userId,
      });
      await invoiceHistory(context.tx, invoice, "status_changed", userId, {
        ...statusChange("sent", "voided"),
        reason,
      });
      await publishInvoiceEvent(
        context,
        SALES_EVENTS.invoiceVoided,
        invoice,
        voided,
        userId,
      );
      announceInvoice(context, invoice);
    },
  );
}

/** Lets the same key be used again after the mail server refused. */
export function forgetPostingKey(
  context: PostingContext,
  workspaceId: string,
  key: string,
) {
  return context.tx
    .delete(postingKeyTable)
    .where(
      and(
        eq(postingKeyTable.workspaceId, workspaceId),
        eq(postingKeyTable.key, key),
      ),
    );
}
