import { roundDecimal } from "@margaya/apps";
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gte,
  ilike,
  inArray,
  lte,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import db from "../database";
import {
  customerContactTable,
  customerTable,
  itemTable,
  type SalesInvoiceStatus,
  salesInvoiceLineTable,
  salesInvoiceTable,
  salesOrderLineTable,
  salesOrderTable,
  serviceJobTable,
  taskTable,
  userTable,
} from "../database/schema";
import {
  companyTotalOf,
  salesTaxRows,
  withTaxLabels,
} from "../finance/sales-tax";
import { notHiddenProject } from "../project/visibility";
import { itemNumber, lineNames } from "../purchase-order/snapshot";
import { salesLineAmount, salesTotals } from "../sales/money";
import { OPEN_STATUSES } from "../sales-order/status";
import { escapeLikePattern } from "../search/like-pattern";
import { workspaceToday } from "../utils/timezone";
import { loadInvoice, loadInvoiceLines } from "./core";
import { buildSnapshot, postalLines, sentSnapshot } from "./snapshot";
import { invoiceActions, isOverdue } from "./status";
import { invoiceTotalSql } from "./totals";

// Reads of invoices: the list, one invoice, the CSV and what customers owe.
// Every price and total is null when `prices` is false. An invoice of a
// service job follows the job's project: who can't see that, can't see it.

export type InvoiceReader = {
  workspaceId: string;
  hiddenProjectIds: readonly string[];
  /** Whether the caller sees sales prices. */
  prices: boolean;
};

export type InvoiceSort =
  | "created"
  | "number"
  | "customer"
  | "invoiceDate"
  | "dueDate"
  | "total";

export type InvoiceFilter = {
  q?: string;
  /** Statuses, or overdue: sent, and its day has passed. */
  status?: readonly (SalesInvoiceStatus | "overdue")[];
  customerId?: string;
  orderId?: string;
  serviceJobId?: string;
  /** Invoice date, both ends included. */
  from?: string;
  to?: string;
};

const invoices = salesInvoiceTable;
const lines = salesInvoiceLineTable;

/** How every read joins what an invoice points at. */
const on = {
  customer: eq(customerTable.id, invoices.customerId),
  job: eq(serviceJobTable.id, invoices.serviceJobId),
  task: eq(taskTable.id, serviceJobTable.taskId),
  order: eq(salesOrderTable.id, invoices.orderId),
};

/** Needs the job's task in the query: `on.job` and `on.task`. */
const visible = (reader: InvoiceReader) =>
  and(
    eq(invoices.workspaceId, reader.workspaceId),
    notHiddenProject(taskTable.projectId, reader.hiddenProjectIds, {
      nullable: true,
    }),
  );

const overdueSql = (today: string) =>
  and(
    eq(invoices.status, "sent"),
    eq(invoices.kind, "invoice"),
    sql`${invoices.dueDate} < ${today}`,
  ) as SQL;

function conditions(
  reader: InvoiceReader,
  filter: InvoiceFilter,
  today: string,
): SQL | undefined {
  const pattern = filter.q ? `%${escapeLikePattern(filter.q)}%` : null;
  const wanted = filter.status ?? [];
  const statuses = wanted.filter(
    (status): status is SalesInvoiceStatus => status !== "overdue",
  );
  return and(
    visible(reader),
    wanted.length > 0
      ? or(
          statuses.length > 0 ? inArray(invoices.status, statuses) : undefined,
          wanted.includes("overdue") ? overdueSql(today) : undefined,
        )
      : undefined,
    filter.customerId ? eq(invoices.customerId, filter.customerId) : undefined,
    filter.orderId ? eq(invoices.orderId, filter.orderId) : undefined,
    filter.serviceJobId
      ? eq(invoices.serviceJobId, filter.serviceJobId)
      : undefined,
    filter.from ? gte(invoices.invoiceDate, filter.from) : undefined,
    filter.to ? lte(invoices.invoiceDate, filter.to) : undefined,
    pattern
      ? or(
          ilike(invoices.number, pattern),
          ilike(invoices.customerPo, pattern),
          ilike(customerTable.name, pattern),
          ilike(salesOrderTable.number, pattern),
          ilike(serviceJobTable.number, pattern),
          exists(
            db
              .select({ one: sql`1` })
              .from(lines)
              .leftJoin(itemTable, eq(itemTable.id, lines.itemId))
              .where(
                and(
                  eq(lines.invoiceId, invoices.id),
                  or(
                    ilike(lines.description, pattern),
                    ilike(lines.customerPartNumber, pattern),
                    ilike(itemTable.number, pattern),
                  ),
                ),
              ),
          ),
        )
      : undefined,
  );
}

const SORTS: Record<InvoiceSort, SQL> = {
  created: sql`${invoices.createdAt}`,
  number: sql`${invoices.number}`,
  customer: sql`lower(${customerTable.name})`,
  invoiceDate: sql`${invoices.invoiceDate}`,
  dueDate: sql`${invoices.dueDate}`,
  total: invoiceTotalSql,
};

const summaryFields = {
  invoice: {
    id: invoices.id,
    number: invoices.number,
    status: invoices.status,
    kind: invoices.kind,
    invoiceDate: invoices.invoiceDate,
    dueDate: invoices.dueDate,
    paidOn: invoices.paidOn,
    currency: invoices.currency,
    customerPo: invoices.customerPo,
    createdAt: invoices.createdAt,
  },
  customer: { id: customerTable.id, name: customerTable.name },
  orderId: salesOrderTable.id,
  orderNumber: salesOrderTable.number,
  jobId: serviceJobTable.id,
  jobNumber: serviceJobTable.number,
  total: invoiceTotalSql,
};

const link = (id: string | null, number: string | null) =>
  id && number ? { id, number } : null;

export async function listInvoices(
  reader: InvoiceReader,
  filter: InvoiceFilter,
  page: { sort: InvoiceSort; desc: boolean; limit: number; offset: number },
) {
  const today = await workspaceToday(reader.workspaceId);
  const where = conditions(reader, filter, today);
  // Sorting by a hidden total would still tell who is bigger.
  const sort = page.sort === "total" && !reader.prices ? "created" : page.sort;
  const [rows, [total]] = await Promise.all([
    db
      .select(summaryFields)
      .from(invoices)
      .innerJoin(customerTable, on.customer)
      .leftJoin(serviceJobTable, on.job)
      .leftJoin(taskTable, on.task)
      .leftJoin(salesOrderTable, on.order)
      .where(where)
      .orderBy(
        page.desc ? desc(SORTS[sort]) : asc(SORTS[sort]),
        desc(invoices.id),
      )
      .limit(page.limit)
      .offset(page.offset),
    db
      .select({ value: count() })
      .from(invoices)
      .innerJoin(customerTable, on.customer)
      .leftJoin(serviceJobTable, on.job)
      .leftJoin(taskTable, on.task)
      .leftJoin(salesOrderTable, on.order)
      .where(where),
  ]);
  return {
    invoices: rows.map(({ invoice, customer, ...row }) => ({
      ...invoice,
      customer,
      order: link(row.orderId, row.orderNumber),
      serviceJob: link(row.jobId, row.jobNumber),
      overdue: isOverdue(invoice, today),
      total: reader.prices ? roundDecimal(row.total, 4) : null,
    })),
    total: total?.value ?? 0,
  };
}

/** The rows of the CSV: one per invoice line, newest invoice first. */
export async function exportRows(
  reader: InvoiceReader,
  filter: InvoiceFilter,
  limit: number,
) {
  const today = await workspaceToday(reader.workspaceId);
  const rows = await db
    .select({
      ...summaryFields,
      taxPercent: invoices.taxPercent,
      customerNumber: customerTable.number,
      line: lines,
      item: { number: itemTable.number, revision: itemTable.revision },
    })
    .from(invoices)
    .innerJoin(customerTable, on.customer)
    .leftJoin(serviceJobTable, on.job)
    .leftJoin(taskTable, on.task)
    .leftJoin(salesOrderTable, on.order)
    .leftJoin(lines, eq(lines.invoiceId, invoices.id))
    .leftJoin(itemTable, eq(itemTable.id, lines.itemId))
    .where(conditions(reader, filter, today))
    .orderBy(
      desc(invoices.createdAt),
      desc(invoices.id),
      asc(lines.position),
      asc(lines.id),
    )
    .limit(limit);
  return rows.map((row) => ({
    ...row,
    overdue: isOverdue(row.invoice, today),
  }));
}

/**
 * What customers owe, per currency: sent and not paid, and the part of it
 * that is overdue. Amounts are null without the right to see prices.
 */
export async function invoiceSummary(
  reader: InvoiceReader,
  filter: Pick<InvoiceFilter, "customerId">,
) {
  const today = await workspaceToday(reader.workspaceId);
  const late = overdueSql(today);
  const rows = await db
    .select({
      currency: invoices.currency,
      openCount: count(),
      overdueCount: sql<number>`count(*) filter (where ${late})`.mapWith(
        Number,
      ),
      open: sql<string>`sum(${invoiceTotalSql})`,
      overdue: sql<string>`coalesce(sum(${invoiceTotalSql}) filter (where ${late}), 0)`,
    })
    .from(invoices)
    .innerJoin(customerTable, on.customer)
    .leftJoin(serviceJobTable, on.job)
    .leftJoin(taskTable, on.task)
    .leftJoin(salesOrderTable, on.order)
    .where(
      and(
        visible(reader),
        eq(invoices.status, "sent"),
        filter.customerId
          ? eq(invoices.customerId, filter.customerId)
          : undefined,
      ),
    )
    .groupBy(invoices.currency)
    .orderBy(asc(invoices.currency));
  return {
    pricesHidden: !reader.prices,
    currencies: rows.map((row) => ({
      currency: row.currency,
      openCount: row.openCount,
      overdueCount: row.overdueCount,
      open: reader.prices ? roundDecimal(row.open, 4) : null,
      overdue: reader.prices ? roundDecimal(row.overdue, 4) : null,
    })),
  };
}

/**
 * Confirmed orders with something left to invoice, those with goods already
 * out first. No prices.
 */
export async function ordersToInvoice(
  workspaceId: string,
  input: { q?: string; customerId?: string; limit: number },
) {
  const line = salesOrderLineTable;
  const billable = sql`case when ${line.closedShortAt} is null then ${line.quantity} else greatest(${line.shippedQuantity}, ${line.invoicedQuantity}) end`;
  const out = sql`case when ${line.kind} = 'charge' then ${billable} else least(${line.shippedQuantity}, ${billable}) end`;
  const ready = sql<boolean>`bool_or(${out} > ${line.invoicedQuantity})`;
  const pattern = input.q ? `%${escapeLikePattern(input.q)}%` : null;
  return db
    .select({
      id: salesOrderTable.id,
      number: salesOrderTable.number,
      customerName: customerTable.name,
      customerPo: salesOrderTable.customerPo,
      ready,
    })
    .from(salesOrderTable)
    .innerJoin(customerTable, eq(customerTable.id, salesOrderTable.customerId))
    .innerJoin(line, eq(line.orderId, salesOrderTable.id))
    .where(
      and(
        eq(salesOrderTable.workspaceId, workspaceId),
        inArray(salesOrderTable.status, [...OPEN_STATUSES]),
        sql`${billable} > ${line.invoicedQuantity}`,
        input.customerId
          ? eq(salesOrderTable.customerId, input.customerId)
          : undefined,
        pattern
          ? or(
              ilike(salesOrderTable.number, pattern),
              ilike(salesOrderTable.customerPo, pattern),
              ilike(customerTable.name, pattern),
            )
          : undefined,
      ),
    )
    .groupBy(salesOrderTable.id, customerTable.id)
    .orderBy(
      desc(ready),
      desc(salesOrderTable.confirmedAt),
      desc(salesOrderTable.id),
    )
    .limit(input.limit);
}

/** Whether the reader may see it: false for a job in a hidden project. */
export async function isInvoiceVisible(
  reader: Pick<InvoiceReader, "workspaceId" | "hiddenProjectIds">,
  invoiceId: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: invoices.id })
    .from(invoices)
    .innerJoin(customerTable, on.customer)
    .leftJoin(serviceJobTable, on.job)
    .leftJoin(taskTable, on.task)
    .leftJoin(salesOrderTable, on.order)
    .where(
      and(visible({ ...reader, prices: false }), eq(invoices.id, invoiceId)),
    )
    .limit(1);
  return rows.length > 0;
}

async function namesOf(ids: readonly (string | null)[]) {
  const wanted = [...new Set(ids.filter((id) => id !== null))];
  const rows = wanted.length
    ? await db
        .select({ id: userTable.id, name: userTable.name })
        .from(userTable)
        .where(inArray(userTable.id, wanted))
    : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  return (id: string | null) => (id ? (byId.get(id) ?? null) : null);
}

export async function invoiceDetail(
  reader: InvoiceReader & {
    can: (permission: Record<string, string[]>) => boolean;
  },
  invoiceId: string,
) {
  const { workspaceId, prices } = reader;
  const invoice = await loadInvoice(db, workspaceId, invoiceId);
  const rows = await loadInvoiceLines(db, invoice.id);
  const orderLineIds = rows.flatMap((line) => line.orderLineId ?? []);
  const [today, text, names, person, [about], orderLines] = await Promise.all([
    workspaceToday(workspaceId),
    sentSnapshot(invoice) ?? buildSnapshot(db, invoice, rows),
    lineNames(db, rows),
    namesOf([invoice.createdBy, invoice.sentBy, invoice.voidedBy]),
    db
      .select({
        customer: {
          id: customerTable.id,
          number: customerTable.number,
          name: customerTable.name,
          status: customerTable.status,
        },
        contact: {
          id: customerContactTable.id,
          name: customerContactTable.name,
          email: customerContactTable.email,
        },
        orderId: salesOrderTable.id,
        orderNumber: salesOrderTable.number,
        jobId: serviceJobTable.id,
        jobNumber: serviceJobTable.number,
      })
      .from(invoices)
      .innerJoin(customerTable, on.customer)
      .leftJoin(serviceJobTable, on.job)
      .leftJoin(taskTable, on.task)
      .leftJoin(salesOrderTable, on.order)
      .leftJoin(
        customerContactTable,
        eq(customerContactTable.id, invoices.contactId),
      )
      .where(eq(invoices.id, invoice.id)),
    orderLineIds.length
      ? db
          .select({
            id: salesOrderLineTable.id,
            quantity: salesOrderLineTable.quantity,
            shippedQuantity: salesOrderLineTable.shippedQuantity,
            invoicedQuantity: salesOrderLineTable.invoicedQuantity,
          })
          .from(salesOrderLineTable)
          .where(inArray(salesOrderLineTable.id, orderLineIds))
      : [],
  ]);
  if (!about) throw new Error("The invoice's customer is missing");
  const labelled = await withTaxLabels(db, invoice.workspaceId, rows);
  const labels = new Map(labelled.map((line) => [line.id, line.taxCode]));
  const totals = salesTotals(labelled, invoice.taxPercent, invoice.currency);
  const money = (value: string, scale = 4) =>
    prices ? roundDecimal(value, scale) : null;
  const ordered = new Map(orderLines.map((line) => [line.id, line]));
  const sentLines = new Map(text.lines.map((line) => [line.id, line]));
  return {
    id: invoice.id,
    number: invoice.number,
    status: invoice.status,
    kind: invoice.kind,
    overdue: isOverdue(invoice, today),
    customer: about.customer,
    contact: about.contact,
    billToId: invoice.billToId,
    billTo: postalLines(text.billTo),
    order: link(about.orderId, about.orderNumber),
    serviceJob: link(about.jobId, about.jobNumber),
    customerPo: invoice.customerPo,
    currency: invoice.currency,
    taxPercent: roundDecimal(invoice.taxPercent, 3),
    invoiceDate: invoice.invoiceDate,
    dueDate: invoice.dueDate,
    terms: invoice.terms,
    customerNotes: invoice.customerNotes,
    subtotal: money(totals.subtotal),
    tax: money(totals.tax),
    total: money(totals.total),
    taxes: salesTaxRows(totals.taxes, prices),
    exchangeRate: invoice.exchangeRate,
    ...(await companyTotalOf(db, invoice, totals.total, prices)),
    pricesHidden: !prices,
    createdBy: person(invoice.createdBy),
    createdAt: invoice.createdAt,
    updatedAt: invoice.updatedAt,
    sentBy: person(invoice.sentBy),
    sentAt: invoice.sentAt,
    emailedAt: invoice.emailedAt,
    emailedTo: invoice.emailedTo,
    paidOn: invoice.paidOn,
    paidNote: invoice.paidNote,
    voidedBy: person(invoice.voidedBy),
    voidedAt: invoice.voidedAt,
    voidReason: invoice.voidReason,
    allowedActions: invoiceActions(invoice.status, reader.can),
    lines: rows.map((line) => {
      const item = line.itemId ? names.items.get(line.itemId) : undefined;
      const onOrder = line.orderLineId
        ? ordered.get(line.orderLineId)
        : undefined;
      return {
        id: line.id,
        item: item
          ? {
              id: item.id,
              // As it was called when the invoice went out.
              number: sentLines.get(line.id)?.itemNumber ?? itemNumber(item),
              name: item.name,
            }
          : null,
        description: line.description,
        customerPartNumber: line.customerPartNumber,
        quantity: roundDecimal(line.quantity),
        unitId: line.unitId,
        unitCode: line.unitId ? (names.units.get(line.unitId) ?? null) : null,
        unitPrice: money(line.unitPrice, 6),
        discountPercent: money(line.discountPercent, 3),
        amount: prices ? salesLineAmount(line, invoice.currency) : null,
        taxCodeId: line.taxCodeId,
        taxCode: labels.get(line.id) ?? null,
        taxRate: line.taxRate ? roundDecimal(line.taxRate, 3) : null,
        orderLine: onOrder
          ? {
              id: onOrder.id,
              quantity: roundDecimal(onOrder.quantity),
              shippedQuantity: roundDecimal(onOrder.shippedQuantity),
              invoicedQuantity: roundDecimal(onOrder.invoicedQuantity),
            }
          : null,
      };
    }),
  };
}
