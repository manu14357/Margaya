import { compareDecimal } from "@margaya/apps";
import { and, asc, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { salesInvoiceLineTable, salesInvoiceTable } from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { salesTotals } from "../sales/money";
import { publishSalesChange, recordEvent } from "../sales/platform";
import { SALES_INVOICE_RECORD_TYPE } from "../sales/types";
import type { PostingContext, Transaction } from "../utils/posting";
import { INVOICE_NOT_FOUND } from "./types";

// Loading, locking and announcing an invoice. Every write locks the order it
// bills first, then the invoice, then reads its lines.

export type InvoiceRow = typeof salesInvoiceTable.$inferSelect;
export type InvoiceLineRow = typeof salesInvoiceLineTable.$inferSelect;

const invoiceIs = (workspaceId: string, invoiceId: string) =>
  and(
    eq(salesInvoiceTable.id, invoiceId),
    eq(salesInvoiceTable.workspaceId, workspaceId),
  );

export async function loadInvoice(
  executor: Executor,
  workspaceId: string,
  invoiceId: string,
): Promise<InvoiceRow> {
  const [row] = await executor
    .select()
    .from(salesInvoiceTable)
    .where(invoiceIs(workspaceId, invoiceId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: INVOICE_NOT_FOUND });
  return row;
}

/** The invoice, locked until the transaction ends; undefined when missing. */
export async function lockInvoice(
  tx: Transaction,
  workspaceId: string,
  invoiceId: string,
): Promise<InvoiceRow | undefined> {
  const [row] = await tx
    .select()
    .from(salesInvoiceTable)
    .where(invoiceIs(workspaceId, invoiceId))
    .for("update");
  return row;
}

export function loadInvoiceLines(
  executor: Executor,
  invoiceId: string,
): Promise<InvoiceLineRow[]> {
  return executor
    .select()
    .from(salesInvoiceLineTable)
    .where(eq(salesInvoiceLineTable.invoiceId, invoiceId))
    .orderBy(
      asc(salesInvoiceLineTable.position),
      asc(salesInvoiceLineTable.id),
    );
}

/** Below what numeric(18, 4) holds, so a sum never overflows elsewhere. */
const MAX_TOTAL = "100000000000";

/** 400 for a total below zero or too large. Deductions are fine as lines. */
export function assertTotal(
  lines: Parameters<typeof salesTotals>[0],
  invoice: Pick<InvoiceRow, "taxPercent" | "currency"> & {
    kind?: InvoiceRow["kind"];
  },
) {
  const { total } = salesTotals(lines, invoice.taxPercent, invoice.currency);
  // A credit note gives money back: its total is at or below zero.
  if (invoice.kind === "credit_note") {
    if (compareDecimal(total, "0") > 0) {
      throw new HTTPException(400, {
        message: "A credit note's total can't be above zero",
      });
    }
    if (compareDecimal(total, `-${MAX_TOTAL}`) <= 0) {
      throw new HTTPException(400, {
        message: "The credit note's total is too large",
      });
    }
    return;
  }
  if (compareDecimal(total, "0") < 0) {
    throw new HTTPException(400, {
      message: "The invoice's total can't be below zero",
    });
  }
  if (compareDecimal(total, MAX_TOTAL) >= 0) {
    throw new HTTPException(400, {
      message: "The invoice's total is too large",
    });
  }
}

/** One entry of the invoice's history. Never pass prices or totals. */
export function invoiceHistory(
  tx: Transaction,
  invoice: Pick<InvoiceRow, "id" | "workspaceId">,
  action: string,
  actorId: string | null,
  changes?: Record<string, unknown> | null,
) {
  return recordEvent(tx, {
    workspaceId: invoice.workspaceId,
    recordType: SALES_INVOICE_RECORD_TYPE,
    recordId: invoice.id,
    action,
    actorId,
    changes: changes ?? null,
  });
}

/** Tells open clients, after the commit, that the invoice changed. */
export function announceInvoice(
  context: Pick<PostingContext, "afterCommit">,
  invoice: Pick<InvoiceRow, "id" | "workspaceId">,
) {
  context.afterCommit(() =>
    publishSalesChange({
      workspaceId: invoice.workspaceId,
      recordType: SALES_INVOICE_RECORD_TYPE,
      recordId: invoice.id,
    }),
  );
}
