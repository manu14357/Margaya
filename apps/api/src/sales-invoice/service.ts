import { and, asc, desc, eq, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  assertCustomerParts,
  type CustomerRow,
  customerProblems,
  loadCustomer,
} from "../customer/service";
import {
  customerContactTable,
  customerSiteTable,
  salesInvoiceLineTable,
  salesInvoiceTable,
  serviceJobTable,
} from "../database/schema";
import { documentExchangeRate } from "../finance/sales-tax";
import type { Executor } from "../inventory/catalog";
import { takeNextNumber } from "../sales/platform";
import { salesSettings } from "../sales/settings";
import { SALES_INVOICE_RECORD_TYPE } from "../sales/types";
import { shiftDate } from "../utils/calendar-date";
import { assertPreflight, type PostingContext } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { announceInvoice, assertTotal, invoiceHistory } from "./core";
import {
  bad,
  checkedPercent,
  type InvoiceLineInput,
  prepareInvoiceLines,
} from "./lines";
import { MAX_LINES } from "./types";

// Making a draft invoice: for a service job, for nothing but a customer, or
// (create.ts) for a sales order. The only writer of new sales_invoice rows.

export type NewInvoice = {
  workspaceId: string;
  /** Null: made by the server in nobody's name. */
  userId: string | null;
  customer: CustomerRow;
  /** Left out: the accounts contact, else the main one. */
  contactId?: string | null;
  /** Left out: the customer's billing address. */
  billToId?: string | null;
  orderId?: string | null;
  serviceJobId?: string | null;
  customerPo?: string | null;
  currency: string;
  /** The order's kept rate; left out, the rate on the invoice date. */
  exchangeRate?: string | null;
  taxPercent?: string;
  /** Left out: the workspace's today. */
  invoiceDate?: string;
  /** Left out: the customer's payment days after the invoice date. */
  dueDate?: string;
  terms?: string | null;
  customerNotes?: string | null;
  lines: readonly InvoiceLineInput[];
  /** Left out: an invoice. A credit note's total is at or below zero. */
  kind?: "invoice" | "credit_note";
};

/** Who gets the invoice when nobody was named. */
async function billingContact(executor: Executor, customerId: string) {
  const [contact] = await executor
    .select({ id: customerContactTable.id })
    .from(customerContactTable)
    .where(eq(customerContactTable.customerId, customerId))
    .orderBy(
      desc(sql`${customerContactTable.role} = 'accounts'`),
      desc(customerContactTable.isPrimary),
      asc(customerContactTable.createdAt),
    )
    .limit(1);
  return contact?.id ?? null;
}

async function billingAddress(executor: Executor, customerId: string) {
  const [site] = await executor
    .select({ id: customerSiteTable.id })
    .from(customerSiteTable)
    .where(
      and(
        eq(customerSiteTable.customerId, customerId),
        eq(customerSiteTable.isBillTo, true),
      ),
    )
    .limit(1);
  return site?.id ?? null;
}

/** When an invoice of `date` is due, by the customer or the Sales setting. */
export async function defaultDueDate(
  executor: Executor,
  customer: Pick<CustomerRow, "workspaceId" | "paymentDays">,
  date: string,
): Promise<string> {
  const days =
    customer.paymentDays ??
    (await salesSettings(executor, customer.workspaceId)).paymentDays;
  return shiftDate(date, days);
}

/** Writes the draft and its lines. The caller has checked what it bills. */
export async function insertInvoice(
  context: PostingContext,
  input: NewInvoice,
): Promise<{ id: string; number: string }> {
  const { tx } = context;
  const { workspaceId, userId, customer } = input;
  if (input.lines.length > MAX_LINES) {
    bad(`An invoice has at most ${MAX_LINES} lines`);
  }
  await assertCustomerParts(tx, customer, {
    contactId: input.contactId,
    billToId: input.billToId,
  });
  const settings = await salesSettings(tx, workspaceId);
  const currency = input.currency.toUpperCase();
  const taxPercent = checkedPercent(
    input.taxPercent ?? customer.taxPercent,
    "taxPercent",
  );
  const lines = await prepareInvoiceLines(tx, workspaceId, input.lines);
  assertTotal(lines as Parameters<typeof assertTotal>[0], {
    taxPercent,
    currency,
    kind: input.kind,
  });
  const invoiceDate =
    input.invoiceDate ?? (await workspaceToday(workspaceId, tx));
  const dueDate =
    input.dueDate ?? (await defaultDueDate(tx, customer, invoiceDate));
  if (dueDate < invoiceDate) bad("dueDate: not before the invoice date");
  const number = await takeNextNumber(tx, {
    workspaceId,
    sequenceKey: SALES_INVOICE_RECORD_TYPE,
  });
  const [invoice] = await tx
    .insert(salesInvoiceTable)
    .values({
      workspaceId,
      number,
      customerId: customer.id,
      contactId:
        input.contactId === undefined
          ? await billingContact(tx, customer.id)
          : input.contactId,
      billToId: input.billToId ?? (await billingAddress(tx, customer.id)),
      orderId: input.orderId ?? null,
      serviceJobId: input.serviceJobId ?? null,
      customerPo: input.customerPo?.trim() || null,
      kind: input.kind ?? "invoice",
      currency,
      // The rate to the company currency, as the order kept it.
      exchangeRate:
        input.exchangeRate !== undefined
          ? input.exchangeRate
          : await documentExchangeRate(tx, workspaceId, currency, invoiceDate),
      taxPercent,
      invoiceDate,
      dueDate,
      terms:
        input.terms === undefined
          ? [customer.paymentTerms, settings.invoiceTerms]
              .filter(Boolean)
              .join("\n") || null
          : input.terms?.trim() || null,
      customerNotes: input.customerNotes?.trim() || null,
      createdBy: userId,
      updatedBy: userId,
    })
    .returning({ id: salesInvoiceTable.id });
  if (!invoice) throw new Error("The invoice was not saved");
  if (lines.length > 0) {
    await tx.insert(salesInvoiceLineTable).values(
      lines.map((line, position) => ({
        ...line,
        workspaceId,
        invoiceId: invoice.id,
        position,
      })),
    );
  }
  const ref = { id: invoice.id, workspaceId };
  await invoiceHistory(tx, ref, "created", userId, {
    customer: customer.name,
    lines: lines.length,
  });
  announceInvoice(context, ref);
  return { id: invoice.id, number };
}

/**
 * Creates a draft invoice for a job or for nothing but a customer. A job has
 * one invoice that stands: 409 with its number while there is one, until it
 * is deleted or voided. Without a job, an inactive customer answers 422.
 */
export async function createDraftInvoice(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string;
    customerId: string;
    contactId?: string | null;
    serviceJobId?: string | null;
    customerPo?: string | null;
    currency: string;
    taxPercent?: string;
    lines: readonly {
      itemId?: string | null;
      description: string;
      unitId?: string | null;
      quantity: string;
      unitPrice: string;
      discountPercent?: string;
    }[];
  },
): Promise<{ id: string; number: string }> {
  const { tx } = context;
  const customer = await loadCustomer(tx, input.workspaceId, input.customerId);
  await assertBillable(tx, {
    workspaceId: input.workspaceId,
    customer,
    serviceJobId: input.serviceJobId,
  });
  return insertInvoice(context, { ...input, customer });
}

/**
 * A job without an invoice that stands, or a customer still in use. A hold
 * doesn't stop us asking for money.
 */
export async function assertBillable(
  tx: PostingContext["tx"],
  input: {
    workspaceId: string;
    customer: CustomerRow;
    serviceJobId?: string | null;
  },
) {
  const { customer, serviceJobId } = input;
  if (serviceJobId) {
    await assertJobUnbilled(tx, input.workspaceId, {
      jobId: serviceJobId,
      customerId: customer.id,
    });
    return;
  }
  assertPreflight(
    customerProblems(customer, "draft").filter(
      (problem) => problem.severity === "block",
    ),
  );
}

async function assertJobUnbilled(
  tx: PostingContext["tx"],
  workspaceId: string,
  input: { jobId: string; customerId: string },
) {
  // Locked, so two people billing one job make one invoice.
  const [job] = await tx
    .select({ customerId: serviceJobTable.customerId })
    .from(serviceJobTable)
    .where(
      and(
        eq(serviceJobTable.id, input.jobId),
        eq(serviceJobTable.workspaceId, workspaceId),
      ),
    )
    .limit(1)
    .for("update");
  if (!job) throw new HTTPException(404, { message: "Service job not found" });
  if (job.customerId !== input.customerId) {
    bad("customerId: not the customer of this job");
  }
  const [standing] = await tx
    .select({ number: salesInvoiceTable.number })
    .from(salesInvoiceTable)
    .where(
      and(
        eq(salesInvoiceTable.serviceJobId, input.jobId),
        ne(salesInvoiceTable.status, "voided"),
      ),
    )
    .limit(1);
  if (standing) {
    throw new HTTPException(409, {
      message: `${standing.number} already bills this job. Void or delete it first`,
    });
  }
}
