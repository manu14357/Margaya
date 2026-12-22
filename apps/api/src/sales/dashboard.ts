import { roundDecimal } from "@margaya/apps";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  ne,
  notInArray,
  type SQL,
  sql,
} from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import db from "../database";
import {
  customerTable,
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  itemTable,
  projectTable,
  salesInvoiceLineTable,
  salesInvoiceTable,
  salesOpportunityTable,
  salesOrderLineTable,
  salesOrderTable,
  salesQuoteTable,
  taskTable,
  unitTable,
  userTable,
} from "../database/schema";
import { companyCurrency } from "../item-cost/service";
import { notHiddenProject } from "../project/visibility";
import { monthsBack } from "../purchase-order/dashboard";
import { currencyDigits } from "../purchase-order/money";
import { itemNumber } from "../purchase-order/snapshot";
import {
  isLateLine,
  isOpenOrder,
  linePromised,
  lineStillToShip,
} from "../sales-order/queries";
import { quantityToShip } from "../sales-order/status";
import { workspaceToday } from "../utils/timezone";
import { SALES_ORDER_RECORD_TYPE } from "./types";

// The sales dashboard: how far deals got, what is still to ship, what is
// late, and what was shipped and invoiced by month. Amounts are before tax and
// one currency at a time: currencies are never added together.

const LATE_LINES = 20;

const orders = salesOrderTable;
const lines = salesOrderLineTable;
const documents = inventoryDocumentTable;
const documentLines = inventoryDocumentLineTable;
const invoices = salesInvoiceTable;
const invoiceLines = salesInvoiceLineTable;
const quotes = salesQuoteTable;

export type DashboardReader = {
  workspaceId: string;
  hiddenProjectIds: readonly string[];
  /** Whether the caller sees sales prices. */
  prices: boolean;
  can: (permission: Record<string, string[]>) => boolean;
  /** For "Assigned to me". */
  userId: string;
};

const RECENT_ORDERS = 5;
const MY_ORDERS = 10;

const net = (quantity: SQL, price: SQL, discount: SQL) =>
  sql<string>`coalesce(sum(${quantity} * ${price} * (100 - ${discount}) / 100), 0)::text`;

/**
 * The same sum in the company currency, at the rate each document
 * kept. Null when one of them kept no rate ("No rate").
 */
const netInCompany = (
  quantity: SQL,
  price: SQL,
  discount: SQL,
  document: { currency: PgColumn; exchangeRate: PgColumn },
  company: string,
) => {
  const rate = sql`case when ${document.currency} = ${company} then 1 else ${document.exchangeRate} end`;
  return sql<
    string | null
  >`case when bool_or((${rate}) is null) then null else coalesce(sum(${quantity} * ${price} * (100 - ${discount}) / 100 * (${rate})), 0)::text end`;
};

const inCurrency = <
  Row extends { currency: string; total: string; companyTotal: string | null },
>(
  rows: Row[],
  company: string,
): Row[] =>
  rows.map((row) => ({
    ...row,
    total: roundDecimal(row.total, currencyDigits(row.currency)),
    companyTotal:
      row.companyTotal === null
        ? null
        : roundDecimal(row.companyTotal, currencyDigits(company)),
  }));

async function funnelOf(
  reader: DashboardReader,
  input: { today: string; from: string; customerId?: string },
) {
  const { workspaceId } = reader;
  const { today, from, customerId } = input;
  const answered = sql`${quotes.answeredAt} >= ${from}::date`;
  const mine = and(
    eq(quotes.workspaceId, workspaceId),
    customerId ? eq(quotes.customerId, customerId) : undefined,
  );
  const readQuotes = reader.can({ sales_quote: ["read"] });
  const [[opportunities], [quoted], [ordered]] = await Promise.all([
    readQuotes
      ? db
          .select({ open: count() })
          .from(salesOpportunityTable)
          .innerJoin(taskTable, eq(taskTable.id, salesOpportunityTable.taskId))
          .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
          .where(
            and(
              eq(salesOpportunityTable.workspaceId, workspaceId),
              eq(salesOpportunityTable.outcome, "open"),
              customerId
                ? eq(salesOpportunityTable.customerId, customerId)
                : undefined,
              isNull(taskTable.deletedAt),
              isNull(projectTable.deletedAt),
              notHiddenProject(taskTable.projectId, reader.hiddenProjectIds),
            ),
          )
      : [],
    readQuotes
      ? db
          .select({
            waiting: sql<number>`count(*) filter (where ${quotes.status} = 'sent' and (${quotes.expiresOn} is null or ${quotes.expiresOn} >= ${today}))::int`,
            won: sql<number>`count(*) filter (where ${quotes.status} in ('accepted', 'partly_accepted') and ${answered})::int`,
            lost: sql<number>`count(*) filter (where ${quotes.status} = 'lost' and ${answered})::int`,
          })
          .from(quotes)
          .where(mine)
      : [],
    db
      .select({ confirmed: count() })
      .from(orders)
      .where(
        and(
          eq(orders.workspaceId, workspaceId),
          customerId ? eq(orders.customerId, customerId) : undefined,
          sql`${orders.confirmedAt} is not null`,
          ne(orders.status, "cancelled"),
          gte(orders.orderDate, from),
        ),
      ),
  ]);
  return {
    // Null: the caller may not see quotes.
    quotes:
      opportunities && quoted
        ? { opportunities: opportunities.open, ...quoted }
        : null,
    orders: ordered?.confirmed ?? 0,
  };
}

/** What left by month, at the prices of the order lines it left for. */
function shippedByMonth(
  workspaceId: string,
  from: string,
  company: string,
  customerId?: string,
) {
  const month = sql<string>`to_char(${documents.postingDate}, 'YYYY-MM')`;
  return db
    .select({
      month,
      currency: orders.currency,
      total: net(
        sql`coalesce(${documentLines.correctedQuantity}, ${documentLines.quantity})`,
        sql`${lines.unitPrice}`,
        sql`${lines.discountPercent}`,
      ),
      companyTotal: netInCompany(
        sql`coalesce(${documentLines.correctedQuantity}, ${documentLines.quantity})`,
        sql`${lines.unitPrice}`,
        sql`${lines.discountPercent}`,
        orders,
        company,
      ),
    })
    .from(documentLines)
    .innerJoin(documents, eq(documents.id, documentLines.documentId))
    .innerJoin(lines, eq(lines.id, documentLines.sourceLineId))
    .innerJoin(orders, eq(orders.id, lines.orderId))
    .where(
      and(
        eq(documents.workspaceId, workspaceId),
        eq(documents.sourceType, SALES_ORDER_RECORD_TYPE),
        eq(documents.kind, "shipment"),
        ne(documents.status, "voided"),
        eq(orders.workspaceId, workspaceId),
        customerId ? eq(orders.customerId, customerId) : undefined,
        gte(documents.postingDate, from),
      ),
    )
    .groupBy(month, orders.currency)
    .orderBy(asc(month), asc(orders.currency));
}

function invoicedByMonth(
  workspaceId: string,
  from: string,
  company: string,
  customerId?: string,
) {
  const month = sql<string>`to_char(${invoices.invoiceDate}, 'YYYY-MM')`;
  return db
    .select({
      month,
      currency: invoices.currency,
      total: net(
        sql`${invoiceLines.quantity}`,
        sql`${invoiceLines.unitPrice}`,
        sql`${invoiceLines.discountPercent}`,
      ),
      companyTotal: netInCompany(
        sql`${invoiceLines.quantity}`,
        sql`${invoiceLines.unitPrice}`,
        sql`${invoiceLines.discountPercent}`,
        invoices,
        company,
      ),
    })
    .from(invoiceLines)
    .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
    .where(
      and(
        eq(invoices.workspaceId, workspaceId),
        inArray(invoices.status, ["sent", "paid"]),
        customerId ? eq(invoices.customerId, customerId) : undefined,
        gte(invoices.invoiceDate, from),
      ),
    )
    .groupBy(month, invoices.currency)
    .orderBy(asc(month), asc(invoices.currency));
}

export async function salesDashboard(
  reader: DashboardReader,
  input: { months: number; customerId?: string },
) {
  const { customerId } = input;
  const { workspaceId, prices } = reader;
  const [today, company] = await Promise.all([
    workspaceToday(workspaceId),
    companyCurrency(db, workspaceId),
  ]);
  const from = monthsBack(today, input.months - 1);
  const mine = and(
    eq(orders.workspaceId, workspaceId),
    customerId ? eq(orders.customerId, customerId) : undefined,
  );
  const readInvoices = reader.can({ sales_invoice: ["read"] });

  const [
    statuses,
    [lineCounts],
    funnel,
    lateLines,
    openValue,
    shipped,
    invoiced,
    recent,
    assigned,
  ] = await Promise.all([
    db
      .select({ status: orders.status, count: count() })
      .from(orders)
      .where(mine)
      .groupBy(orders.status),
    db
      .select({
        late: sql<number>`count(*) filter (where ${isLateLine(today)})::int`,
        toInvoice: sql<number>`count(distinct ${orders.id}) filter (where ${isOpenOrder} and ${lines.shippedQuantity} > ${lines.invoicedQuantity})::int`,
      })
      .from(lines)
      .innerJoin(orders, eq(orders.id, lines.orderId))
      .where(mine),
    funnelOf(reader, { today, from, customerId }),
    db
      .select({
        line: lines,
        orderId: orders.id,
        orderNumber: orders.number,
        customerId: customerTable.id,
        customerName: customerTable.name,
        ownerName: userTable.name,
        itemNumber: itemTable.number,
        itemRevision: itemTable.revision,
        unitCode: unitTable.code,
        dueDate: sql<string>`${linePromised}::text`,
      })
      .from(lines)
      .innerJoin(orders, eq(orders.id, lines.orderId))
      .innerJoin(customerTable, eq(customerTable.id, orders.customerId))
      .leftJoin(userTable, eq(userTable.id, orders.ownerId))
      .leftJoin(itemTable, eq(itemTable.id, lines.itemId))
      .leftJoin(unitTable, eq(unitTable.id, lines.unitId))
      .where(and(mine, isLateLine(today)))
      .orderBy(asc(linePromised), asc(orders.number), asc(lines.position))
      .limit(LATE_LINES + 1),
    prices
      ? db
          .select({
            currency: orders.currency,
            total: net(
              sql`(${lines.quantity} - ${lines.shippedQuantity})`,
              sql`${lines.unitPrice}`,
              sql`${lines.discountPercent}`,
            ),
            companyTotal: netInCompany(
              sql`(${lines.quantity} - ${lines.shippedQuantity})`,
              sql`${lines.unitPrice}`,
              sql`${lines.discountPercent}`,
              orders,
              company,
            ),
          })
          .from(lines)
          .innerJoin(orders, eq(orders.id, lines.orderId))
          .where(and(mine, isOpenOrder, lineStillToShip))
          .groupBy(orders.currency)
          .orderBy(asc(orders.currency))
      : null,
    prices ? shippedByMonth(workspaceId, from, company, customerId) : null,
    prices && readInvoices
      ? invoicedByMonth(workspaceId, from, company, customerId)
      : null,
    orderList(mine, desc(orders.createdAt), RECENT_ORDERS),
    orderList(
      and(
        mine,
        eq(orders.ownerId, reader.userId),
        notInArray(orders.status, ["closed", "cancelled"]),
      ),
      sql`${orders.promisedDate} asc nulls last`,
      MY_ORDERS,
    ),
  ]);

  const statusCount = (...wanted: string[]) =>
    statuses
      .filter((row) => wanted.includes(row.status))
      .reduce((sum, row) => sum + row.count, 0);
  const months: string[] = [];
  for (let back = input.months - 1; back >= 0; back -= 1) {
    months.push(monthsBack(today, back).slice(0, 7));
  }
  return {
    today,
    counts: {
      toShip: statusCount("open", "partly_shipped"),
      lateLines: lineCounts?.late ?? 0,
      // Orders with something shipped that no invoice names yet.
      toInvoice: readInvoices ? (lineCounts?.toInvoice ?? 0) : null,
      draft: statusCount("draft"),
      inApproval: statusCount("in_approval"),
    },
    funnel,
    pricesHidden: !prices,
    companyCurrency: company,
    openValue: openValue && inCurrency(openValue, company),
    months,
    shippedByMonth: shipped && inCurrency(shipped, company),
    invoicedByMonth: invoiced && inCurrency(invoiced, company),
    lateLines: lateLines.slice(0, LATE_LINES).map((row) => ({
      id: row.line.id,
      order: { id: row.orderId, number: row.orderNumber },
      customer: { id: row.customerId, name: row.customerName },
      ownerName: row.ownerName,
      item: row.itemNumber
        ? itemNumber({
            number: row.itemNumber,
            revision: row.itemRevision ?? "",
          })
        : null,
      description: row.line.description,
      toShipQuantity: quantityToShip(row.line),
      unitCode: row.unitCode,
      dueDate: row.dueDate,
    })),
    moreLateLines: lateLines.length > LATE_LINES,
    recentOrders: recent,
    myOrders: assigned,
  };
}

/** A short list of orders: number, customer, status and dates. No amounts. */
function orderList(where: SQL | undefined, order: SQL, limit: number) {
  return db
    .select({
      id: orders.id,
      number: orders.number,
      status: orders.status,
      customer: { id: customerTable.id, name: customerTable.name },
      promisedDate: sql<string | null>`${orders.promisedDate}::text`,
      createdAt: orders.createdAt,
    })
    .from(orders)
    .innerJoin(customerTable, eq(customerTable.id, orders.customerId))
    .where(where)
    .orderBy(order, desc(orders.id))
    .limit(limit);
}
