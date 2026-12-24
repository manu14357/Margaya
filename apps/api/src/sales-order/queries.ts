import { addDecimal, roundDecimal } from "@margaya/apps";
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
  isNull,
  lte,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import db from "../database";
import {
  columnTable,
  customerContactTable,
  customerTable,
  inventoryDocumentTable,
  itemTable,
  type PostalAddress,
  projectTable,
  type SalesOrderStatus,
  salesInvoiceTable,
  salesOrderLineTable,
  salesOrderTable,
  salesOrderWorkTable,
  salesQuoteTable,
  siteTable,
  taskApprovalApproverTable,
  taskApprovalRequestTable,
  taskTable,
  userTable,
  workOrderTable,
} from "../database/schema";
import {
  companyTotalOf,
  salesTaxRows,
  withTaxLabels,
} from "../finance/sales-tax";
import { stockLevels } from "../inventory/balances";
import type { Executor } from "../inventory/catalog";
import { isInventoryAppOn } from "../inventory/platform";
import { isProductionAppOn } from "../production/platform";
import { withUnreadTasks } from "../project/visibility";
import { itemNumber, lineNames } from "../purchase-order/snapshot";
import { isPurchasingAppOn } from "../purchasing/platform";
import { salesLineAmount } from "../sales/money";
import { SALES_ORDER_RECORD_TYPE } from "../sales/types";
import { postalLines } from "../sales-invoice/snapshot";
import { escapeLikePattern } from "../search/like-pattern";
import { workspaceToday } from "../utils/timezone";
import { copiedAddresses } from "./confirm";
import {
  loadOrder,
  loadOrderLines,
  needsApprovalAgain,
  type OrderLineRow,
  type OrderRow,
} from "./core";
import {
  allowedOrderActions,
  billableQuantity,
  isLineShipped,
  isOpenStatus,
  OPEN_STATUSES,
  orderTotals,
  quantityToInvoice,
  quantityToShip,
} from "./status";

// Reads of sales orders: the list, one order and the rows of the CSV. Every
// price and total is null when `prices` is false. An order belongs to no
// project; work in a project the caller can't see is left unnamed.

export type OrderReader = {
  workspaceId: string;
  hiddenProjectIds: readonly string[];
  /** Whether the caller sees sales prices (maySeeSalesPrices). */
  prices: boolean;
};

export type OrderSort = "created" | "number" | "customer" | "orderDate" | "due";

export type OrderFilter = {
  q?: string;
  /**
   * Statuses, "to_ship" (open, goods still to send), "late", or "to_invoice"
   * (open, and goods left that no invoice bills).
   */
  status?: readonly (SalesOrderStatus | "to_ship" | "late" | "to_invoice")[];
  customerId?: string;
  itemId?: string;
  siteId?: string;
  ownerId?: string;
  /** Order date, both ends included. */
  from?: string;
  to?: string;
};

const orders = salesOrderTable;
const lines = salesOrderLineTable;

/** Goods still to send on this line. */
export const lineStillToShip = sql`${lines.kind} <> 'charge' and ${lines.closedShortAt} is null and ${lines.shippedQuantity} < ${lines.quantity}`;

/** Goods of this line left, and no invoice bills them yet. */
export const lineToInvoice = sql`${lines.shippedQuantity} > ${lines.invoicedQuantity}`;

/** When a line was promised: its own day, else the order's. */
export const linePromised = sql<
  string | null
>`coalesce(${lines.promisedDate}, ${orders.promisedDate})`;

export const isOpenOrder = inArray(orders.status, [...OPEN_STATUSES]);

/** Lines that should have left before `today`; joined with their orders. */
export const isLateLine = (today: string) =>
  and(isOpenOrder, lineStillToShip, sql`${linePromised} < ${today}`) as SQL;

/** The first day something still to ship is promised for. */
const nextDue = sql<
  string | null
>`(select min(${linePromised})::text from ${lines} where ${lines.orderId} = ${orders.id} and ${lineStillToShip})`;

const withLine = (condition: SQL | undefined) =>
  exists(
    db
      .select({ one: sql`1` })
      .from(lines)
      .leftJoin(itemTable, eq(itemTable.id, lines.itemId))
      .where(and(eq(lines.orderId, orders.id), condition)),
  );

function orderConditions(
  reader: OrderReader,
  filter: OrderFilter,
  today: string,
): SQL | undefined {
  const pattern = filter.q ? `%${escapeLikePattern(filter.q)}%` : null;
  const wanted = filter.status ?? [];
  const statuses = wanted.filter(
    (status): status is SalesOrderStatus =>
      status !== "to_ship" && status !== "late" && status !== "to_invoice",
  );
  return and(
    eq(orders.workspaceId, reader.workspaceId),
    wanted.length > 0
      ? or(
          statuses.length > 0 ? inArray(orders.status, statuses) : undefined,
          wanted.includes("to_ship")
            ? inArray(orders.status, ["open", "partly_shipped"])
            : undefined,
          wanted.includes("late")
            ? and(isOpenOrder, sql`${nextDue} < ${today}`)
            : undefined,
          wanted.includes("to_invoice")
            ? and(isOpenOrder, withLine(lineToInvoice))
            : undefined,
        )
      : undefined,
    filter.customerId ? eq(orders.customerId, filter.customerId) : undefined,
    filter.siteId ? eq(orders.siteId, filter.siteId) : undefined,
    filter.ownerId ? eq(orders.ownerId, filter.ownerId) : undefined,
    filter.itemId ? withLine(eq(lines.itemId, filter.itemId)) : undefined,
    filter.from ? gte(orders.orderDate, filter.from) : undefined,
    filter.to ? lte(orders.orderDate, filter.to) : undefined,
    pattern
      ? or(
          ilike(orders.number, pattern),
          ilike(orders.customerPo, pattern),
          ilike(customerTable.name, pattern),
          ilike(customerTable.number, pattern),
          withLine(
            or(
              ilike(lines.description, pattern),
              ilike(lines.customerPartNumber, pattern),
              ilike(itemTable.number, pattern),
            ),
          ),
        )
      : undefined,
  );
}

const SORTS: Record<OrderSort, SQL> = {
  created: sql`${orders.createdAt}`,
  number: sql`${orders.number}`,
  customer: sql`lower(${customerTable.name})`,
  orderDate: sql`${orders.orderDate}`,
  due: sql`case when ${isOpenOrder} then ${nextDue} end`,
};

const owner = alias(userTable, "owner");

/** The lines of several orders, in their own order. */
async function linesOf(orderIds: readonly string[]) {
  const byOrder = new Map<string, OrderLineRow[]>(
    orderIds.map((id) => [id, []]),
  );
  if (orderIds.length === 0) return byOrder;
  const rows = await db
    .select()
    .from(lines)
    .where(inArray(lines.orderId, [...orderIds]))
    .orderBy(asc(lines.position), asc(lines.id));
  for (const row of rows) byOrder.get(row.orderId)?.push(row);
  return byOrder;
}

export async function listOrders(
  reader: OrderReader,
  filter: OrderFilter,
  page: { sort: OrderSort; desc: boolean; limit: number; offset: number },
) {
  const today = await workspaceToday(reader.workspaceId);
  const where = orderConditions(reader, filter, today);
  const by = SORTS[page.sort];
  const [rows, [total]] = await Promise.all([
    db
      .select({
        order: orders,
        customerName: customerTable.name,
        ownerName: owner.name,
        nextDue,
      })
      .from(orders)
      .innerJoin(customerTable, eq(customerTable.id, orders.customerId))
      .leftJoin(owner, eq(owner.id, orders.ownerId))
      .where(where)
      .orderBy(
        page.desc ? sql`${by} desc nulls last` : sql`${by} asc nulls last`,
        desc(orders.id),
      )
      .limit(page.limit)
      .offset(page.offset),
    db
      .select({ value: count() })
      .from(orders)
      .innerJoin(customerTable, eq(customerTable.id, orders.customerId))
      .where(where),
  ]);
  const byOrder = await linesOf(rows.map((row) => row.order.id));
  return {
    orders: rows.map(({ order, customerName, ownerName, nextDue: due }) => {
      const own = byOrder.get(order.id) ?? [];
      const goods = own.filter((line) => line.kind !== "charge");
      const dueDate = isOpenStatus(order.status)
        ? due
        : order.status === "draft" || order.status === "in_approval"
          ? order.promisedDate
          : null;
      return {
        id: order.id,
        number: order.number,
        status: order.status,
        customer: { id: order.customerId, name: customerName },
        customerPo: order.customerPo,
        owner:
          order.ownerId && ownerName
            ? { id: order.ownerId, name: ownerName }
            : null,
        orderDate: order.orderDate,
        dueDate,
        late: isOpenStatus(order.status) && due !== null && due < today,
        currency: order.currency,
        total: reader.prices ? orderTotals(order, own).total : null,
        lineCount: goods.length,
        shippedLineCount: goods.filter(isLineShipped).length,
        createdAt: order.createdAt,
      };
    }),
    total: total?.value ?? 0,
  };
}

/** The rows of the CSV: one per order line, in the list's own order. */
export async function exportRows(
  reader: OrderReader,
  filter: OrderFilter,
  limit: number,
) {
  const today = await workspaceToday(reader.workspaceId);
  return db
    .select({
      order: orders,
      line: lines,
      customerName: customerTable.name,
      customerNumber: customerTable.number,
      ownerName: owner.name,
      siteName: siteTable.name,
      itemNumber: itemTable.number,
      itemRevision: itemTable.revision,
      promised: sql<string | null>`${linePromised}::text`,
    })
    .from(orders)
    .innerJoin(customerTable, eq(customerTable.id, orders.customerId))
    .leftJoin(lines, eq(lines.orderId, orders.id))
    .leftJoin(itemTable, eq(itemTable.id, lines.itemId))
    .leftJoin(owner, eq(owner.id, orders.ownerId))
    .leftJoin(siteTable, eq(siteTable.id, orders.siteId))
    .where(orderConditions(reader, filter, today))
    .orderBy(desc(orders.createdAt), desc(orders.id), asc(lines.position))
    .limit(limit);
}

async function peopleOf(ids: readonly (string | null)[]) {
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

async function approvalOf(order: OrderRow, hidden: readonly string[]) {
  if (!order.approvalRequestId) return null;
  const [request] = await db
    .select({
      status: taskApprovalRequestTable.status,
      taskId: taskTable.id,
      title: taskTable.title,
      number: taskTable.number,
      projectId: taskTable.projectId,
      slug: projectTable.slug,
    })
    .from(taskApprovalRequestTable)
    .innerJoin(taskTable, eq(taskTable.id, taskApprovalRequestTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(eq(taskApprovalRequestTable.id, order.approvalRequestId));
  if (!request) return null;
  const approvers = await db
    .select({
      id: taskApprovalApproverTable.id,
      name: taskApprovalApproverTable.userName,
      decision: taskApprovalApproverTable.decision,
    })
    .from(taskApprovalApproverTable)
    .where(eq(taskApprovalApproverTable.requestId, order.approvalRequestId))
    .orderBy(asc(taskApprovalApproverTable.position));
  return {
    status: request.status,
    approvers,
    task: (await withUnreadTasks(hidden)).includes(request.projectId)
      ? null
      : {
          id: request.taskId,
          key: `${request.slug}-${request.number}`,
          title: request.title,
          projectId: request.projectId,
        },
  };
}

async function shipmentsOf(order: OrderRow) {
  return db
    .select({
      id: inventoryDocumentTable.id,
      number: inventoryDocumentTable.number,
      status: inventoryDocumentTable.status,
      postingDate: inventoryDocumentTable.postingDate,
      shippingMethod: inventoryDocumentTable.shippingMethod,
      incoterm: inventoryDocumentTable.incoterm,
      carrier: inventoryDocumentTable.carrier,
      trackingNumber: inventoryDocumentTable.trackingNumber,
      siteName: siteTable.name,
      shippedBy: userTable.name,
    })
    .from(inventoryDocumentTable)
    .leftJoin(siteTable, eq(siteTable.id, inventoryDocumentTable.siteId))
    .leftJoin(userTable, eq(userTable.id, inventoryDocumentTable.postedBy))
    .where(
      and(
        eq(inventoryDocumentTable.workspaceId, order.workspaceId),
        eq(inventoryDocumentTable.sourceType, SALES_ORDER_RECORD_TYPE),
        eq(inventoryDocumentTable.sourceId, order.id),
      ),
    )
    .orderBy(desc(inventoryDocumentTable.createdAt));
}

/** Tasks and work orders made for the lines; unnamed in a hidden project. */
async function workOf(orderId: string, hidden: readonly string[]) {
  const rows = await db
    .select({
      id: salesOrderWorkTable.id,
      lineId: salesOrderWorkTable.lineId,
      quantity: salesOrderWorkTable.quantity,
      taskId: taskTable.id,
      title: taskTable.title,
      number: taskTable.number,
      projectId: taskTable.projectId,
      slug: projectTable.slug,
      columnName: columnTable.name,
      group: columnTable.group,
      workOrderId: workOrderTable.id,
      workOrderNumber: workOrderTable.number,
      workOrderStatus: workOrderTable.status,
    })
    .from(salesOrderWorkTable)
    .innerJoin(lines, eq(lines.id, salesOrderWorkTable.lineId))
    .innerJoin(taskTable, eq(taskTable.id, salesOrderWorkTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(columnTable, eq(columnTable.id, taskTable.columnId))
    .leftJoin(
      workOrderTable,
      eq(workOrderTable.id, salesOrderWorkTable.workOrderId),
    )
    .where(
      and(
        eq(lines.orderId, orderId),
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
      ),
    )
    .orderBy(asc(salesOrderWorkTable.createdAt));
  const unread = await withUnreadTasks(hidden);
  return rows.map((row) => {
    const seen = !hidden.includes(row.projectId);
    return {
      id: row.id,
      lineId: row.lineId,
      quantity: roundDecimal(row.quantity),
      done:
        row.group === "completed" ||
        row.workOrderStatus === "completed" ||
        row.workOrderStatus === "closed",
      cancelled:
        row.group === "cancelled" || row.workOrderStatus === "cancelled",
      task: !unread.includes(row.projectId)
        ? {
            id: row.taskId,
            key: `${row.slug}-${row.number}`,
            title: row.title,
            projectId: row.projectId,
            status: row.columnName,
          }
        : null,
      workOrder:
        seen && row.workOrderId && row.workOrderNumber && row.workOrderStatus
          ? {
              id: row.workOrderId,
              number: row.workOrderNumber,
              status: row.workOrderStatus,
            }
          : null,
    };
  });
}

/** Stock at the order's site (every site without one) per item, or null. */
async function availableOf(order: OrderRow, itemIds: readonly string[]) {
  const available = new Map(itemIds.map((id) => [id, "0"]));
  for (const level of await stockLevels(db, {
    workspaceId: order.workspaceId,
    itemIds: [...available.keys()],
    ...(order.siteId ? { siteId: order.siteId } : {}),
  })) {
    available.set(
      level.itemId,
      addDecimal(available.get(level.itemId) ?? "0", level.available),
    );
  }
  return available;
}

async function invoicesOf(orderId: string) {
  return db
    .select({
      id: salesInvoiceTable.id,
      number: salesInvoiceTable.number,
      status: salesInvoiceTable.status,
      invoiceDate: salesInvoiceTable.invoiceDate,
      dueDate: salesInvoiceTable.dueDate,
    })
    .from(salesInvoiceTable)
    .where(eq(salesInvoiceTable.orderId, orderId))
    .orderBy(desc(salesInvoiceTable.createdAt));
}

/** Item and unit of each line, as every paper and page prints them. */
export async function describedLines(
  executor: Executor,
  orderLines: readonly OrderLineRow[],
) {
  const { items, units } = await lineNames(executor, orderLines);
  return orderLines.map((line) => {
    const item = line.itemId ? items.get(line.itemId) : undefined;
    return {
      line,
      item: item
        ? {
            id: item.id,
            number: itemNumber(item),
            name: item.name,
            unitCode: item.unitCode,
            tracking: item.tracking,
          }
        : null,
      unitCode:
        item?.unitCode ??
        (line.unitId ? (units.get(line.unitId) ?? null) : null),
    };
  });
}

const addressOf = (
  siteId: string | null,
  copied: PostalAddress | null,
  now: PostalAddress | null,
) => {
  const address = copied ?? now;
  return address ? { id: siteId, lines: postalLines(address) } : null;
};

export async function orderDetail(
  reader: OrderReader & {
    can: (permission: Record<string, string[]>) => boolean;
  },
  orderId: string,
) {
  const { workspaceId, prices, can } = reader;
  const order = await loadOrder(db, workspaceId, orderId);
  const orderLines = await loadOrderLines(db, order.id);
  const open = isOpenStatus(order.status);
  const [
    today,
    described,
    person,
    approval,
    needsApproval,
    shipments,
    work,
    addresses,
    inventoryOn,
    productionOn,
    purchasingOn,
    [about],
    invoices,
  ] = await Promise.all([
    workspaceToday(workspaceId),
    describedLines(db, orderLines),
    peopleOf([
      order.ownerId,
      order.createdBy,
      order.confirmedBy,
      order.closedBy,
      order.cancelledBy,
    ]),
    approvalOf(order, reader.hiddenProjectIds),
    needsApprovalAgain(db, order, orderLines),
    shipmentsOf(order),
    workOf(order.id, reader.hiddenProjectIds),
    copiedAddresses(db, order),
    isInventoryAppOn(workspaceId),
    isProductionAppOn(workspaceId),
    isPurchasingAppOn(workspaceId),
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
          phone: customerContactTable.phone,
        },
        site: { id: siteTable.id, name: siteTable.name },
        quote: {
          id: salesQuoteTable.id,
          number: salesQuoteTable.number,
          revision: salesQuoteTable.revision,
        },
      })
      .from(orders)
      .innerJoin(customerTable, eq(customerTable.id, orders.customerId))
      .leftJoin(
        customerContactTable,
        eq(customerContactTable.id, orders.contactId),
      )
      .leftJoin(siteTable, eq(siteTable.id, orders.siteId))
      .leftJoin(salesQuoteTable, eq(salesQuoteTable.id, orders.quoteId))
      .where(eq(orders.id, order.id)),
    can({ sales_invoice: ["read"] }) ? invoicesOf(order.id) : null,
  ]);
  if (!about) throw new Error("The order's customer is missing");
  const toPick =
    inventoryOn && can({ stock: ["read"] })
      ? described.filter(
          ({ line, item }) =>
            item &&
            item.tracking !== "none" &&
            !isLineShipped(line) &&
            order.status !== "closed" &&
            order.status !== "cancelled",
        )
      : [];
  const available = await availableOf(order, [
    ...new Set(toPick.flatMap(({ item }) => item?.id ?? [])),
  ]);
  const labelled = await withTaxLabels(db, order.workspaceId, orderLines);
  const taxCodeOf = new Map(labelled.map((line) => [line.id, line.taxCode]));
  const totals = orderTotals(order, labelled);
  const money = (value: string, scale = 6) =>
    prices ? roundDecimal(value, scale) : null;

  return {
    id: order.id,
    number: order.number,
    status: order.status,
    customer: about.customer,
    contact: about.contact,
    quote: can({ sales_quote: ["read"] }) ? about.quote : null,
    customerPo: order.customerPo,
    owner: person(order.ownerId),
    // Confirmed orders print the addresses copied onto them.
    shipTo: addressOf(order.shipToId, order.shipTo, addresses.shipTo),
    billTo: addressOf(order.billToId, order.billTo, addresses.billTo),
    site: about.site,
    orderDate: order.orderDate,
    promisedDate: order.promisedDate,
    terms: order.terms,
    shippingMethod: order.shippingMethod,
    incoterm: order.incoterm,
    carrier: order.carrier,
    customerNotes: order.customerNotes,
    internalNotes: order.internalNotes,
    currency: order.currency,
    taxPercent: roundDecimal(order.taxPercent, 3),
    subtotal: money(totals.subtotal, 4),
    tax: money(totals.tax, 4),
    total: money(totals.total, 4),
    taxes: salesTaxRows(totals.taxes, prices),
    exchangeRate: order.exchangeRate,
    ...(await companyTotalOf(db, order, totals.total, prices)),
    pricesHidden: !prices,
    needsApproval,
    approval,
    createdBy: person(order.createdBy),
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    confirmedBy: person(order.confirmedBy),
    confirmedAt: order.confirmedAt,
    closedBy: person(order.closedBy),
    closedAt: order.closedAt,
    cancelledBy: person(order.cancelledBy),
    cancelledAt: order.cancelledAt,
    cancelReason: order.cancelReason,
    emailedAt: order.emailedAt,
    emailedTo: order.emailedTo,
    inventoryOn,
    productionOn,
    purchasingOn,
    allowedActions: allowedOrderActions(
      { status: order.status, needsApproval },
      orderLines,
      can,
    ),
    lines: described.map(({ line, item, unitCode }) => {
      const shipped = isLineShipped(line);
      const dueDate =
        line.kind === "charge"
          ? null
          : (line.promisedDate ?? order.promisedDate);
      return {
        id: line.id,
        kind: line.kind,
        item,
        description: line.description,
        customerPartNumber: line.customerPartNumber,
        unitId: line.unitId,
        unitCode,
        quantity: roundDecimal(line.quantity),
        shippedQuantity: roundDecimal(line.shippedQuantity),
        invoicedQuantity: roundDecimal(line.invoicedQuantity),
        toShipQuantity: quantityToShip(line),
        toInvoiceQuantity: quantityToInvoice(line),
        availableQuantity: toPick.some((entry) => entry.line.id === line.id)
          ? (available.get(line.itemId ?? "") ?? "0")
          : null,
        unitPrice: money(line.unitPrice),
        discountPercent: money(line.discountPercent, 3),
        priceSource: prices ? line.priceSource : null,
        priceTrace: prices ? line.priceTrace : null,
        taxCodeId: line.taxCodeId,
        taxCode: taxCodeOf.get(line.id) ?? null,
        taxRate: line.taxRate === null ? null : roundDecimal(line.taxRate, 3),
        amount: prices
          ? salesLineAmount(
              { ...line, quantity: billableQuantity(line) },
              order.currency,
            )
          : null,
        promisedDate: line.promisedDate,
        dueDate,
        late: open && !shipped && dueDate !== null && dueDate < today,
        shipped,
        fulfilment: line.fulfilment,
        closedShortAt: line.closedShortAt,
        closedShortReason: line.closedShortReason,
        note: line.note,
        work: work
          .filter((entry) => entry.lineId === line.id)
          .map(({ lineId: _, ...entry }) => entry),
      };
    }),
    shipments,
    invoices,
  };
}
