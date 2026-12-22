import { multiplyDecimal, roundDecimal } from "@margaya/apps";
import { HTTPException } from "hono/http-exception";
import { exchangeRateOn } from "../costing/exchange";
import { loadCustomer } from "../customer/service";
import type { Executor } from "../inventory/catalog";
import { assertBillable, insertInvoice } from "../sales-invoice/service";
import type { PostingContext } from "../utils/posting";

// The one way billing runs make draft invoices: billable time and expenses
// of projects (costing/billing.ts) and the fees of service contracts
// (service-contract/billing.ts). A draft is only a proposal: a person checks
// it and sends it. Amounts never leave through events; the invoice's own
// event carries its number and status.

export type BillingLine = {
  description: string;
  quantity: string;
  unitPrice: string;
};

/**
 * The factor from `from` to `to` on `date`: 1 for the same currency, 422
 * when Costing has no exchange rate for the day.
 */
export async function billingRate(
  executor: Executor,
  input: { workspaceId: string; from: string; to: string; date: string },
): Promise<string> {
  if (input.from.toUpperCase() === input.to.toUpperCase()) return "1";
  const rate = await exchangeRateOn(executor, {
    workspaceId: input.workspaceId,
    from: input.from,
    to: input.to,
    date: input.date,
  });
  if (rate === null) {
    throw new HTTPException(422, {
      message: `No exchange rate from ${input.from} to ${input.to} on ${input.date}. Add one in Costing.`,
    });
  }
  return rate;
}

/** An amount at a rate, as an invoice price. */
export const atRate = (amount: string, rate: string) =>
  roundDecimal(multiplyDecimal(amount, rate, 12), 6);

/**
 * A draft invoice for a customer, in the customer's currency unless one is
 * given. 422 without lines; an inactive or blocked customer is refused as
 * for any invoice.
 */
export async function draftBillingInvoice(
  context: PostingContext,
  input: {
    workspaceId: string;
    /** Null: drafted by the server in nobody's name. */
    userId: string | null;
    customerId: string;
    currency?: string;
    invoiceDate?: string;
    customerNotes?: string | null;
    lines: readonly BillingLine[];
  },
): Promise<{ id: string; number: string }> {
  if (input.lines.length === 0) {
    throw new HTTPException(422, { message: "There is nothing to bill" });
  }
  const customer = await loadCustomer(
    context.tx,
    input.workspaceId,
    input.customerId,
  );
  await assertBillable(context.tx, {
    workspaceId: input.workspaceId,
    customer,
  });
  return insertInvoice(context, {
    workspaceId: input.workspaceId,
    userId: input.userId,
    customer,
    currency: input.currency ?? customer.currency,
    ...(input.invoiceDate ? { invoiceDate: input.invoiceDate } : {}),
    customerNotes: input.customerNotes ?? null,
    lines: input.lines,
  });
}
