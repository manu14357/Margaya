import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { assertCustomerParts, loadCustomer } from "../customer/service";
import { salesInvoiceLineTable, salesInvoiceTable } from "../database/schema";
import { removeRecordData } from "../sales/platform";
import { SALES_INVOICE_RECORD_TYPE } from "../sales/types";
import type { PostingContext } from "../utils/posting";
import {
  type InvoiceCall,
  type LockedInvoice,
  onInvoice,
  saveInvoice,
  syncOrder,
} from "./action";
import {
  announceInvoice,
  assertTotal,
  invoiceHistory,
  loadInvoiceLines,
} from "./core";
import {
  bad,
  checkedPercent,
  type InvoiceLineInput,
  prepareInvoiceLines,
  type TypedInvoiceLine,
  withCustomerPrices,
} from "./lines";
import { defaultDueDate } from "./service";
import { LINE_NOT_FOUND, MAX_LINES } from "./types";

// Changing a draft. A sent invoice is never edited: it is voided and made
// again.

export type InvoicePatch = {
  contactId?: string | null;
  billToId?: string | null;
  customerPo?: string | null;
  currency?: string;
  taxPercent?: string;
  invoiceDate?: string;
  dueDate?: string;
  terms?: string | null;
  customerNotes?: string | null;
};

const trimmed = (value: string | null | undefined) =>
  value === undefined ? undefined : value?.trim() || null;

/** Checks the total, saves who changed it and tells open screens. */
async function finish(
  { invoice, lines: before, order }: LockedInvoice,
  context: PostingContext,
  input: {
    userId: string;
    set?: Parameters<typeof saveInvoice>[2];
    changes: Record<string, unknown>;
    acknowledgedWarnings?: readonly string[];
  },
) {
  const { userId } = input;
  const saved = await saveInvoice(context, invoice, {
    ...input.set,
    updatedBy: userId,
  });
  const lines = await loadInvoiceLines(context.tx, invoice.id);
  assertTotal(lines, saved);
  await syncOrder(context, {
    order,
    userId,
    before,
    after: lines,
    acknowledgedWarnings: input.acknowledgedWarnings,
  });
  await invoiceHistory(context.tx, invoice, "updated", userId, input.changes);
  announceInvoice(context, invoice);
}

export async function updateInvoice(
  call: InvoiceCall & { patch: InvoicePatch },
) {
  const { patch, userId, workspaceId } = call;
  await onInvoice(call, "edit", "invoice_update", async (locked, context) => {
    const { invoice } = locked;
    const customer = await loadCustomer(
      context.tx,
      workspaceId,
      invoice.customerId,
    );
    await assertCustomerParts(context.tx, customer, patch);
    const currency = patch.currency?.toUpperCase();
    if (currency && currency !== invoice.currency && invoice.orderId) {
      bad("currency: an order's invoice keeps the order's currency");
    }
    const invoiceDate = patch.invoiceDate ?? invoice.invoiceDate;
    const dueDate =
      patch.dueDate ??
      // A new date moves the due day with it, as a new invoice would.
      (invoiceDate === invoice.invoiceDate
        ? invoice.dueDate
        : await defaultDueDate(context.tx, customer, invoiceDate));
    if (dueDate < invoiceDate) bad("dueDate: not before the invoice date");
    await finish(locked, context, {
      userId,
      set: {
        contactId: patch.contactId,
        billToId: patch.billToId,
        customerPo: trimmed(patch.customerPo),
        currency,
        taxPercent:
          patch.taxPercent === undefined
            ? undefined
            : checkedPercent(patch.taxPercent, "taxPercent"),
        invoiceDate,
        dueDate,
        terms: trimmed(patch.terms),
        customerNotes: trimmed(patch.customerNotes),
      },
      changes: { fields: Object.keys(patch) },
    });
  });
}

type Acknowledged = { acknowledgedWarnings?: readonly string[] };

export async function addLine(call: InvoiceCall & { line: TypedInvoiceLine }) {
  const { workspaceId, userId } = call;
  await onInvoice(call, "edit", "invoice_line_add", async (locked, context) => {
    const { invoice, lines } = locked;
    if (lines.length >= MAX_LINES) {
      bad(`An invoice has at most ${MAX_LINES} lines`);
    }
    const [line] = await prepareInvoiceLines(
      context.tx,
      workspaceId,
      await withCustomerPrices(context.tx, {
        workspaceId,
        customer: await loadCustomer(
          context.tx,
          workspaceId,
          invoice.customerId,
        ),
        currency: invoice.currency,
        lines: [call.line],
      }),
    );
    if (!line) throw new Error("No line to add");
    await context.tx.insert(salesInvoiceLineTable).values({
      ...line,
      workspaceId,
      invoiceId: invoice.id,
      position: Math.max(-1, ...lines.map(({ position }) => position)) + 1,
    });
    await finish(locked, context, {
      userId,
      changes: { lineAdded: line.description },
    });
  });
}

export async function updateLine(
  call: InvoiceCall &
    Acknowledged & {
      lineId: string;
      patch: Partial<Omit<InvoiceLineInput, "orderLineId" | "taxRate">>;
    },
) {
  const { workspaceId, userId, lineId, patch } = call;
  await onInvoice(
    call,
    "edit",
    "invoice_line_update",
    async (locked, context) => {
      const line = lineOf(locked, lineId);
      if (line.orderLineId && patch.itemId !== undefined) {
        bad("itemId: a line of an order keeps its item");
      }
      const [next] = await prepareInvoiceLines(context.tx, workspaceId, [
        {
          ...line,
          ...patch,
          // A code picked again copies its rate today.
          ...(patch.taxCodeId !== undefined ? { taxRate: null } : {}),
        },
      ]);
      await context.tx
        .update(salesInvoiceLineTable)
        .set({ ...next, updatedAt: new Date() })
        .where(eq(salesInvoiceLineTable.id, line.id));
      await finish(locked, context, {
        userId,
        changes: {
          line: next?.description ?? line.description,
          // Never a price: history is read by everyone who reads the invoice.
          fields: Object.keys(patch),
        },
        acknowledgedWarnings: call.acknowledgedWarnings,
      });
    },
  );
}

export async function removeLine(call: InvoiceCall & { lineId: string }) {
  const { userId, lineId } = call;
  await onInvoice(
    call,
    "edit",
    "invoice_line_remove",
    async (locked, context) => {
      const line = lineOf(locked, lineId);
      await context.tx
        .delete(salesInvoiceLineTable)
        .where(
          and(
            eq(salesInvoiceLineTable.id, line.id),
            eq(salesInvoiceLineTable.invoiceId, locked.invoice.id),
          ),
        );
      await finish(locked, context, {
        userId,
        changes: { lineRemoved: line.description },
      });
    },
  );
}

function lineOf({ lines }: LockedInvoice, lineId: string) {
  const line = lines.find(({ id }) => id === lineId);
  if (!line) throw new HTTPException(404, { message: LINE_NOT_FOUND });
  return line;
}

/** Only a draft. What it billed of an order can be billed again. */
export async function deleteInvoice(call: InvoiceCall) {
  const { workspaceId, userId } = call;
  await onInvoice(
    call,
    "delete",
    "invoice_delete",
    async ({ invoice, lines, order }, context) => {
      await syncOrder(context, { order, userId, before: lines, after: [] });
      await removeRecordData(context.tx, {
        workspaceId,
        recordType: SALES_INVOICE_RECORD_TYPE,
        recordId: invoice.id,
      });
      await context.tx
        .delete(salesInvoiceTable)
        .where(eq(salesInvoiceTable.id, invoice.id));
      await invoiceHistory(context.tx, invoice, "deleted", userId, {
        number: invoice.number,
      });
      announceInvoice(context, invoice);
    },
  );
}
