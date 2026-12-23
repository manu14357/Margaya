import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { salesInvoiceTable } from "../database/schema";
import { SALES_INVOICE_RECORD_TYPE } from "../sales/types";
import {
  addInvoiced,
  lockSalesOrder,
  type SalesOrderRow,
} from "../sales-order/service";
import {
  assertTransition,
  type PostingContext,
  withSafePosting,
} from "../utils/posting";
import {
  type InvoiceLineRow,
  type InvoiceRow,
  loadInvoice,
  loadInvoiceLines,
  lockInvoice,
} from "./core";
import { type InvoiceAction, invoiceMachine } from "./status";
import { INVOICE_NOT_FOUND } from "./types";

// Every change of one invoice runs through `onInvoice`: one transaction, the
// order it bills locked first, then the invoice, its status read under both
// locks. Of two people doing the same thing at once one gets a 409.

export type InvoiceCall = {
  workspaceId: string;
  userId: string;
  invoiceId: string;
  idempotencyKey?: string | null;
};

export type LockedInvoice = {
  invoice: InvoiceRow;
  lines: InvoiceLineRow[];
  order: SalesOrderRow | null;
};

export async function onInvoice<Result>(
  call: InvoiceCall,
  action: InvoiceAction | null,
  scope: string,
  run: (locked: LockedInvoice, context: PostingContext) => Promise<Result>,
): Promise<{ result: Result; replayed: boolean }> {
  return withSafePosting(
    {
      workspaceId: call.workspaceId,
      userId: call.userId,
      scope: `sales.${scope}`,
      recordType: SALES_INVOICE_RECORD_TYPE,
      recordId: call.invoiceId,
      idempotencyKey: call.idempotencyKey,
      // Which order it bills never changes, so this read needs no lock.
      lock: (tx) => loadInvoice(tx, call.workspaceId, call.invoiceId),
    },
    async (known, context) => {
      const order = known.orderId
        ? await lockSalesOrder(context, call.workspaceId, known.orderId)
        : null;
      const invoice = await lockInvoice(
        context.tx,
        call.workspaceId,
        call.invoiceId,
      );
      if (!invoice) {
        throw new HTTPException(404, { message: INVOICE_NOT_FOUND });
      }
      if (action) assertTransition(invoiceMachine, invoice.status, action);
      const lines = await loadInvoiceLines(context.tx, invoice.id);
      return run({ invoice, lines, order }, context);
    },
  );
}

type Billed = { orderLineId?: string | null; quantity: string };

/** Quantities per order line, lines of one order line added together. */
export function billedPerLine(lines: readonly Billed[]): Map<string, string> {
  const sums = new Map<string, string>();
  for (const line of lines) {
    if (!line.orderLineId) continue;
    sums.set(
      line.orderLineId,
      addDecimal(sums.get(line.orderLineId) ?? "0", line.quantity),
    );
  }
  return sums;
}

/** What changes on the order when its invoice goes from `before` to `after`. */
export function billedDifference(
  before: readonly Billed[],
  after: readonly Billed[],
): { orderLineId: string; quantity: string }[] {
  const was = billedPerLine(before);
  const now = billedPerLine(after);
  return [...new Set([...was.keys(), ...now.keys()])].sort().flatMap((id) => {
    const quantity = addDecimal(now.get(id) ?? "0", `-${was.get(id) ?? "0"}`);
    return compareDecimal(quantity, "0") === 0
      ? []
      : [{ orderLineId: id, quantity }];
  });
}

/** Tells the order what is billed now. The caller holds the order's lock. */
export async function syncOrder(
  context: PostingContext,
  input: {
    order: SalesOrderRow | null;
    userId: string;
    before: readonly Billed[];
    after: readonly Billed[];
    acknowledgedWarnings?: readonly string[];
  },
) {
  const lines = billedDifference(input.before, input.after);
  if (lines.length === 0) return;
  if (!input.order) {
    throw new HTTPException(400, {
      message: "orderLineId: this invoice bills no sales order",
    });
  }
  await addInvoiced(context, {
    order: input.order,
    userId: input.userId,
    lines,
    acknowledgedWarnings: input.acknowledgedWarnings,
  });
}

export async function saveInvoice(
  context: PostingContext,
  invoice: Pick<InvoiceRow, "id" | "workspaceId">,
  set: Partial<typeof salesInvoiceTable.$inferInsert>,
): Promise<InvoiceRow> {
  const [saved] = await context.tx
    .update(salesInvoiceTable)
    .set({ ...set, updatedAt: new Date() })
    .where(
      and(
        eq(salesInvoiceTable.id, invoice.id),
        eq(salesInvoiceTable.workspaceId, invoice.workspaceId),
      ),
    )
    .returning();
  if (!saved) throw new HTTPException(404, { message: INVOICE_NOT_FOUND });
  return saved;
}
