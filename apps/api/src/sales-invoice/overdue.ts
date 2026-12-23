import { and, eq, isNull, lt, sql } from "drizzle-orm";
import db from "../database";
import {
  customerTable,
  salesInvoiceTable,
  workspaceAppTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { notifySystem } from "../notification/system";
import { SALES_APP_KEY } from "../sales/types";
import { HOURLY_JOB_HOLD_MS, withJobLease } from "../scheduler/leader-lock";
import { memberIdsWith } from "../utils/member-ids-with";
import { workspaceToday } from "../utils/timezone";

// Sent invoices whose due day has passed in their workspace's time zone. The
// lists already work "overdue" out from the day; this job writes down that
// people were told, so each invoice is told once: to the person who made it
// and to everyone with sales_invoice:update. The notice names the invoice and
// the customer, never an amount. Hourly, so it comes at most an hour after
// the workspace's midnight; one instance at a time, with or without Redis.

export const INVOICE_OVERDUE_TYPE = "sales_invoice_overdue";
const LEASE = "sales-invoice-overdue";
const LEASE_MS = 10 * 60 * 1000;
const WORKSPACES = 500;
const INVOICES = 500;

export type InvoiceOverdueOutcome = { degraded: boolean; flagged: number };

type Flagged = {
  id: string;
  number: string;
  createdBy: string | null;
  customerName: string;
};

/** Flags one workspace's overdue invoices once each, then tells people. */
export async function flagOverdueInvoicesOf(
  workspaceId: string,
  today: string,
): Promise<number> {
  const candidates = await db
    .select({ id: salesInvoiceTable.id })
    .from(salesInvoiceTable)
    .where(
      and(
        eq(salesInvoiceTable.workspaceId, workspaceId),
        eq(salesInvoiceTable.status, "sent"),
        eq(salesInvoiceTable.kind, "invoice"),
        lt(salesInvoiceTable.dueDate, today),
        isNull(salesInvoiceTable.overdueNoticedAt),
      ),
    )
    .orderBy(salesInvoiceTable.dueDate)
    .limit(INVOICES);
  if (candidates.length === 0) return 0;
  const flagged: Flagged[] = [];
  for (const { id } of candidates) {
    // The guard makes it once, also when two runs meet or the invoice was
    // paid or voided a moment ago.
    const [row] = await db
      .update(salesInvoiceTable)
      .set({ overdueNoticedAt: new Date() })
      .where(
        and(
          eq(salesInvoiceTable.id, id),
          eq(salesInvoiceTable.status, "sent"),
          lt(salesInvoiceTable.dueDate, today),
          isNull(salesInvoiceTable.overdueNoticedAt),
        ),
      )
      .returning({
        id: salesInvoiceTable.id,
        number: salesInvoiceTable.number,
        createdBy: salesInvoiceTable.createdBy,
        customerId: salesInvoiceTable.customerId,
      });
    if (!row) continue;
    const [customer] = await db
      .select({ name: customerTable.name })
      .from(customerTable)
      .where(eq(customerTable.id, row.customerId));
    flagged.push({ ...row, customerName: customer?.name ?? "" });
  }
  if (flagged.length === 0) return 0;
  const [updaters, readers] = await Promise.all([
    memberIdsWith(workspaceId, { sales_invoice: ["update"] }),
    memberIdsWith(workspaceId, { sales_invoice: ["read"] }),
  ]);
  for (const invoice of flagged) {
    await notifyOverdue(workspaceId, invoice, updaters, readers);
    // Workspace rules hear it once per invoice; never an amount.
    await publishEvent("sales_invoice.overdue", {
      workspaceId,
      salesInvoiceId: invoice.id,
      number: invoice.number,
    });
  }
  return flagged.length;
}

/** Who is told: the maker while they may read invoices, and every updater. */
export function overdueAudience(
  createdBy: string | null,
  updaters: readonly string[],
  readers: readonly string[],
): string[] {
  const audience = new Set(updaters);
  if (createdBy && readers.includes(createdBy)) audience.add(createdBy);
  return [...audience];
}

async function notifyOverdue(
  workspaceId: string,
  invoice: Flagged,
  updaters: readonly string[],
  readers: readonly string[],
) {
  for (const userId of overdueAudience(invoice.createdBy, updaters, readers)) {
    try {
      await notifySystem({
        userId,
        type: INVOICE_OVERDUE_TYPE,
        // English fallbacks for email and digests; the web renders the type.
        title: `${invoice.number} is overdue`,
        content: `${invoice.customerName || "The customer"} has not paid it by its due date.`,
        eventData: {
          workspaceId,
          salesInvoiceId: invoice.id,
          invoiceNumber: invoice.number,
          customerName: invoice.customerName,
        },
        resourceId: workspaceId,
        resourceType: "workspace",
        actorId: null,
      });
    } catch (error) {
      console.error("sales: failed to send an overdue notice", error);
    }
  }
}

async function flagOverdueInvoices(now: Date): Promise<InvoiceOverdueOutcome> {
  let degraded = false;
  let flagged = 0;
  const workspaces = await db
    .selectDistinct({ id: salesInvoiceTable.workspaceId })
    .from(salesInvoiceTable)
    .innerJoin(
      workspaceAppTable,
      and(
        eq(workspaceAppTable.workspaceId, salesInvoiceTable.workspaceId),
        eq(workspaceAppTable.appKey, SALES_APP_KEY),
        eq(workspaceAppTable.enabled, true),
      ),
    )
    .where(
      and(
        eq(salesInvoiceTable.status, "sent"),
        eq(salesInvoiceTable.kind, "invoice"),
        isNull(salesInvoiceTable.overdueNoticedAt),
        // No time zone is more than a day ahead of UTC.
        sql`${salesInvoiceTable.dueDate} < (${now.toISOString()}::timestamptz at time zone 'UTC')::date + 1`,
      ),
    )
    .limit(WORKSPACES);
  for (const { id } of workspaces) {
    try {
      flagged += await flagOverdueInvoicesOf(id, await workspaceToday(id));
    } catch (error) {
      degraded = true;
      console.error("sales: failed to flag overdue invoices", error);
    }
  }
  return { degraded, flagged };
}

/** The scheduler entry: one bounded pass on one instance at a time. */
export function runInvoiceOverdue(now: Date = new Date()) {
  return withJobLease(
    LEASE,
    () => flagOverdueInvoices(now),
    () => ({ degraded: false, flagged: 0 }),
    { leaseMs: LEASE_MS, holdMs: HOURLY_JOB_HOLD_MS },
  );
}
