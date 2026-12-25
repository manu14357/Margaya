import { compareDecimal, roundDecimal } from "@margaya/apps";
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
import { alias } from "drizzle-orm/pg-core";
import { addressLines } from "../company-profile/service";
import db from "../database";
import {
  inventoryDocumentTable,
  itemTable,
  type PurchaseOrderStatus,
  projectTable,
  purchaseOrderLineTable,
  purchaseOrderRevisionTable,
  purchaseOrderTable,
  siteTable,
  supplierContactTable,
  supplierLocationTable,
  supplierQuoteTable,
  supplierTable,
  taskApprovalApproverTable,
  taskApprovalRequestTable,
  taskTable,
  userTable,
} from "../database/schema";
import { loadTaxCodes } from "../finance/tax-codes";
import { isInventoryAppOn } from "../inventory/platform";
import { notHiddenProject, withUnreadTasks } from "../project/visibility";
import { PURCHASE_ORDER_RECORD_TYPE } from "../purchasing/types";
import { escapeLikePattern } from "../search/like-pattern";
import { workspaceToday } from "../utils/timezone";
import {
  loadOrder,
  loadOrderLines,
  type OrderLineRow,
  type OrderRow,
} from "./core";
import { orderTotals } from "./money";
import { itemNumber, lineNames, readSnapshot } from "./snapshot";
import {
  allowedOrderActions,
  isLineComplete,
  isOpenStatus,
  OPEN_STATUSES,
  outstandingQuantity,
} from "./status";

// Reads of purchase orders: the list, one order and its revisions. Every
// price and total is null when `prices` is false, and orders of projects the
// caller can't see are left out.

export type OrderReader = {
  workspaceId: string;
  hiddenProjectIds: readonly string[];
  /** Whether the caller sees prices (maySeePrices). */
  prices: boolean;
};

export type OrderSort =
  | "created"
  | "number"
  | "supplier"
  | "orderDate"
  | "due"
  | "total";

export type OrderFilter = {
  q?: string;
  /** Statuses, "open" (released, goods still to come) or "late". */
  status?: readonly (PurchaseOrderStatus | "open" | "late")[];
  supplierId?: string;
  itemId?: string;
  projectId?: string;
  siteId?: string;
  buyerId?: string;
  /** Order date, both ends included. */
  from?: string;
  to?: string;
};

const orders = purchaseOrderTable;
const lines = purchaseOrderLineTable;

const lineStillComing = sql`${lines.shortClosedAt} is null and ${lines.receivedQuantity} < ${lines.quantity}`;

/** When a line is due: what was promised, else what was asked for. */
export const lineDueDate = sql<
  string | null
>`coalesce(${lines.promisedDate}, ${orders.promisedDate}, ${lines.requiredDate}, ${orders.requiredDate})`;

/** The first day something of the order is due; null when nothing is. */
const nextDueDate = sql<
  string | null
>`(select min(${lineDueDate})::text from ${lines} where ${lines.orderId} = ${orders.id} and ${lineStillComing})`;

export const isOpenOrder = inArray(orders.status, [...OPEN_STATUSES]);

/** Open with goods still to come: what people mean by "open orders". */
export const isAwaitedOrder = inArray(orders.status, [
  "released",
  "partially_received",
]);

/** Open orders with a line that should have arrived before `today`. */
export const isLateOrder = (today: string) =>
  and(isOpenOrder, sql`${nextDueDate} < ${today}`) as SQL;

/** Lines that should have arrived before `today`; joined with orders. */
export const isLateLine = (today: string) =>
  and(isOpenOrder, lineStillComing, sql`${lineDueDate} < ${today}`) as SQL;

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
    (status): status is PurchaseOrderStatus =>
      status !== "open" && status !== "late",
  );
  return and(
    eq(orders.workspaceId, reader.workspaceId),
    notHiddenProject(orders.projectId, reader.hiddenProjectIds, {
      nullable: true,
    }),
    wanted.length > 0
      ? or(
          statuses.length > 0 ? inArray(orders.status, statuses) : undefined,
          wanted.includes("open") ? isAwaitedOrder : undefined,
          wanted.includes("late") ? isLateOrder(today) : undefined,
        )
      : undefined,
    filter.supplierId ? eq(orders.supplierId, filter.supplierId) : undefined,
    filter.projectId ? eq(orders.projectId, filter.projectId) : undefined,
    filter.siteId ? eq(orders.shipToSiteId, filter.siteId) : undefined,
    filter.buyerId ? eq(orders.buyerId, filter.buyerId) : undefined,
    filter.itemId ? withLine(eq(lines.itemId, filter.itemId)) : undefined,
    filter.from ? gte(orders.orderDate, filter.from) : undefined,
    filter.to ? lte(orders.orderDate, filter.to) : undefined,
    pattern
      ? or(
          ilike(orders.number, pattern),
          ilike(orders.supplierReference, pattern),
          ilike(supplierTable.name, pattern),
          withLine(
            or(
              ilike(lines.description, pattern),
              ilike(lines.supplierPartNumber, pattern),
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
  supplier: sql`lower(${supplierTable.name})`,
  orderDate: sql`${orders.orderDate}`,
  due: sql`case when ${isOpenOrder} then ${nextDueDate} end`,
  total: sql`${orders.total}`,
};

const buyer = alias(userTable, "buyer");

export async function listOrders(
  reader: OrderReader,
  filter: OrderFilter,
  page: { sort: OrderSort; desc: boolean; limit: number; offset: number },
) {
  const today = await workspaceToday(reader.workspaceId);
  const where = orderConditions(reader, filter, today);
  // Sorting by a hidden total would still tell who is bigger.
  const sort = page.sort === "total" && !reader.prices ? "created" : page.sort;
  const by = SORTS[sort];
  const [rows, [total]] = await Promise.all([
    db
      .select({
        order: orders,
        supplierName: supplierTable.name,
        buyerName: buyer.name,
        projectName: projectTable.name,
        nextDue: sql<string | null>`${nextDueDate}`,
        lineCount: sql<number>`(select count(*)::int from ${lines} where ${lines.orderId} = ${orders.id})`,
        completeCount: sql<number>`(select count(*)::int from ${lines} where ${lines.orderId} = ${orders.id} and not (${lineStillComing}))`,
      })
      .from(orders)
      .innerJoin(supplierTable, eq(supplierTable.id, orders.supplierId))
      .leftJoin(buyer, eq(buyer.id, orders.buyerId))
      .leftJoin(projectTable, eq(projectTable.id, orders.projectId))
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
      .innerJoin(supplierTable, eq(supplierTable.id, orders.supplierId))
      .where(where),
  ]);
  return {
    orders: rows.map((row) => orderSummary(row, reader.prices, today)),
    total: total?.value ?? 0,
  };
}

type SummaryRow = {
  order: OrderRow;
  supplierName: string;
  buyerName: string | null;
  projectName: string | null;
  nextDue: string | null;
  lineCount: number;
  completeCount: number;
};

function orderSummary(row: SummaryRow, prices: boolean, today: string) {
  const { order } = row;
  const open = isOpenStatus(order.status);
  const dueDate = open ? row.nextDue : null;
  return {
    id: order.id,
    number: order.number,
    status: order.status,
    amending: order.amending,
    revision: order.revision,
    supplier: { id: order.supplierId, name: row.supplierName },
    buyer:
      order.buyerId && row.buyerName
        ? { id: order.buyerId, name: row.buyerName }
        : null,
    project:
      order.projectId && row.projectName
        ? { id: order.projectId, name: row.projectName }
        : null,
    orderDate: order.orderDate,
    requiredDate: order.requiredDate,
    promisedDate: order.promisedDate,
    dueDate,
    late: dueDate !== null && dueDate < today,
    currency: order.currency,
    total: prices ? roundDecimal(order.total, 4) : null,
    lineCount: row.lineCount,
    completeLineCount: row.completeCount,
    sentAt: order.sentAt,
    acknowledgedAt: order.acknowledgedAt,
    createdAt: order.createdAt,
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
      supplierName: supplierTable.name,
      buyerName: buyer.name,
      projectName: projectTable.name,
      siteName: siteTable.name,
      itemNumber: itemTable.number,
      itemRevision: itemTable.revision,
      unitId: lines.unitId,
      due: sql<string | null>`${lineDueDate}::text`,
    })
    .from(orders)
    .innerJoin(supplierTable, eq(supplierTable.id, orders.supplierId))
    .leftJoin(lines, eq(lines.orderId, orders.id))
    .leftJoin(itemTable, eq(itemTable.id, lines.itemId))
    .leftJoin(buyer, eq(buyer.id, orders.buyerId))
    .leftJoin(projectTable, eq(projectTable.id, orders.projectId))
    .leftJoin(siteTable, eq(siteTable.id, orders.shipToSiteId))
    .where(orderConditions(reader, filter, today))
    .orderBy(desc(orders.createdAt), desc(orders.id), asc(lines.position))
    .limit(limit);
}

function dueDateOf(order: OrderRow, line: OrderLineRow): string | null {
  return (
    line.promisedDate ??
    order.promisedDate ??
    line.requiredDate ??
    order.requiredDate
  );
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

/** Tasks by id, without those in projects the caller can't see. */
async function tasksOf(
  ids: readonly (string | null)[],
  hidden: readonly string[],
) {
  const wanted = [...new Set(ids.filter((id) => id !== null))];
  const rows = wanted.length
    ? await db
        .select({
          id: taskTable.id,
          title: taskTable.title,
          number: taskTable.number,
          projectId: taskTable.projectId,
          projectSlug: projectTable.slug,
        })
        .from(taskTable)
        .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
        .where(
          and(
            inArray(taskTable.id, wanted),
            notHiddenProject(
              taskTable.projectId,
              await withUnreadTasks(hidden),
            ),
          ),
        )
    : [];
  const byId = new Map(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        key: `${row.projectSlug}-${row.number}`,
        title: row.title,
        projectId: row.projectId,
      },
    ]),
  );
  return (id: string | null) => (id ? (byId.get(id) ?? null) : null);
}

async function approvalOf(order: OrderRow) {
  if (!order.approvalRequestId) return null;
  const [request] = await db
    .select({ status: taskApprovalRequestTable.status })
    .from(taskApprovalRequestTable)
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
  return { status: request.status, approvers };
}

async function receiptsOf(order: OrderRow) {
  // A drop shipment went straight to the customer: its receipt has no site.
  return db
    .select({
      id: inventoryDocumentTable.id,
      number: inventoryDocumentTable.number,
      status: inventoryDocumentTable.status,
      postingDate: inventoryDocumentTable.postingDate,
      reference: inventoryDocumentTable.reference,
      siteName: siteTable.name,
      receivedBy: userTable.name,
    })
    .from(inventoryDocumentTable)
    .leftJoin(siteTable, eq(siteTable.id, inventoryDocumentTable.siteId))
    .leftJoin(userTable, eq(userTable.id, inventoryDocumentTable.postedBy))
    .where(
      and(
        eq(inventoryDocumentTable.workspaceId, order.workspaceId),
        eq(inventoryDocumentTable.sourceType, PURCHASE_ORDER_RECORD_TYPE),
        eq(inventoryDocumentTable.sourceId, order.id),
      ),
    )
    .orderBy(desc(inventoryDocumentTable.createdAt));
}

export async function orderDetail(
  reader: OrderReader & {
    can: (permission: Record<string, string[]>) => boolean;
  },
  orderId: string,
) {
  const { workspaceId, prices } = reader;
  const order = await loadOrder(db, workspaceId, orderId);
  const orderLines = await loadOrderLines(db, order.id);
  const today = await workspaceToday(workspaceId);
  const totals = orderTotals({ ...order, lines: orderLines });
  const taxCodes = await loadTaxCodes(
    db,
    workspaceId,
    orderLines.flatMap((line) => line.taxCodeId ?? []),
  );
  const open = isOpenStatus(order.status);
  const [
    { items, units },
    person,
    task,
    approval,
    receipts,
    inventoryOn,
    [about],
  ] = await Promise.all([
    lineNames(db, orderLines),
    peopleOf([
      order.buyerId,
      order.createdBy,
      order.releasedBy,
      order.closedBy,
      ...orderLines.map((line) => line.shortClosedBy),
    ]),
    tasksOf(
      [
        order.approvalTaskId,
        order.requestTaskId,
        ...orderLines.map((line) => line.taskId),
      ],
      reader.hiddenProjectIds,
    ),
    approvalOf(order),
    receiptsOf(order),
    isInventoryAppOn(workspaceId),
    db
      .select({
        supplier: {
          id: supplierTable.id,
          name: supplierTable.name,
          status: supplierTable.status,
        },
        contact: {
          id: supplierContactTable.id,
          name: supplierContactTable.name,
          email: supplierContactTable.email,
          phone: supplierContactTable.phone,
        },
        location: supplierLocationTable,
        site: { id: siteTable.id, name: siteTable.name },
        project: { id: projectTable.id, name: projectTable.name },
        quote: { id: supplierQuoteTable.id, number: supplierQuoteTable.number },
      })
      .from(orders)
      .innerJoin(supplierTable, eq(supplierTable.id, orders.supplierId))
      .leftJoin(
        supplierContactTable,
        eq(supplierContactTable.id, orders.contactId),
      )
      .leftJoin(
        supplierLocationTable,
        eq(supplierLocationTable.id, orders.locationId),
      )
      .leftJoin(siteTable, eq(siteTable.id, orders.shipToSiteId))
      .leftJoin(projectTable, eq(projectTable.id, orders.projectId))
      .leftJoin(
        supplierQuoteTable,
        eq(supplierQuoteTable.id, orders.supplierQuoteId),
      )
      .where(eq(orders.id, order.id)),
  ]);
  if (!about) throw new Error("The order's supplier is missing");
  const money = (value: string, scale = 4) =>
    prices ? roundDecimal(value, scale) : null;

  const detailLines = orderLines.map((line, index) => {
    const item = line.itemId ? items.get(line.itemId) : undefined;
    const complete = isLineComplete(line);
    const dueDate = dueDateOf(order, line);
    return {
      id: line.id,
      kind: line.kind,
      item: item
        ? {
            id: item.id,
            number: itemNumber(item),
            name: item.name,
            unitCode: item.unitCode,
            tracking: item.tracking,
          }
        : null,
      description: line.description,
      supplierPartNumber: line.supplierPartNumber,
      quantity: roundDecimal(line.quantity),
      unitId: line.unitId,
      unitCode: line.unitId ? (units.get(line.unitId) ?? null) : null,
      conversionFactor: roundDecimal(line.conversionFactor, 12),
      unitPrice: money(line.unitPrice, 6),
      setupPrice: money(line.setupPrice),
      amount: prices ? (totals.lineAmounts[index] ?? "0") : null,
      taxCodeId: line.taxCodeId,
      taxCode: line.taxCodeId
        ? (taxCodes.get(line.taxCodeId)?.code ?? null)
        : null,
      taxRate: line.taxRate === null ? null : roundDecimal(line.taxRate, 3),
      requiredDate: line.requiredDate,
      promisedDate: line.promisedDate,
      dueDate,
      late: open && !complete && dueDate !== null && dueDate < today,
      receivedQuantity: roundDecimal(line.receivedQuantity),
      outstandingQuantity: outstandingQuantity(line),
      complete,
      shortClosedAt: line.shortClosedAt,
      shortClosedBy: person(line.shortClosedBy),
      lastReceivedAt: line.lastReceivedAt,
      task: task(line.taskId),
      note: line.note,
    };
  });

  return {
    id: order.id,
    number: order.number,
    status: order.status,
    amending: order.amending,
    changeReason: order.changeReason,
    revision: order.revision,
    supplier: about.supplier,
    contact: about.contact,
    location: about.location
      ? {
          id: about.location.id,
          name: about.location.name,
          address: addressLines(about.location),
        }
      : null,
    currency: order.currency,
    orderDate: order.orderDate,
    requiredDate: order.requiredDate,
    promisedDate: order.promisedDate,
    supplierReference: order.supplierReference,
    shipToSite: about.site,
    shipToText: order.shipToText,
    paymentTerms: order.paymentTerms,
    shippingMethod: order.shippingMethod,
    incoterm: order.incoterm,
    carrier: order.carrier,
    internalNotes: order.internalNotes,
    supplierNotes: order.supplierNotes,
    subtotal: money(totals.subtotal),
    shippingCost: money(order.shippingCost),
    taxAmount: money(order.taxAmount),
    total: money(totals.total),
    taxFromCodes: totals.taxes.length > 0,
    taxes: totals.taxes.map((row) => ({
      taxCodeId: row.taxCodeId,
      code: row.taxCodeId ? (taxCodes.get(row.taxCodeId)?.code ?? null) : null,
      rate: roundDecimal(row.rate, 3),
      base: prices ? row.base : null,
      tax: prices ? row.tax : null,
    })),
    approvedTotal:
      order.approvedTotal === null ? null : money(order.approvedTotal),
    pricesHidden: !prices,
    project: about.project,
    buyer: person(order.buyerId),
    createdBy: person(order.createdBy),
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    releasedBy: person(order.releasedBy),
    releasedAt: order.releasedAt,
    closedBy: person(order.closedBy),
    closedAt: order.closedAt,
    closeReason: order.closeReason,
    sentAt: order.sentAt,
    sentTo: order.sentTo,
    acknowledgedAt: order.acknowledgedAt,
    acknowledgedBy: order.acknowledgedBy,
    acknowledgementNote: order.acknowledgementNote,
    approval,
    approvalTask: task(order.approvalTaskId),
    requestTask: task(order.requestTaskId),
    supplierQuote: about.quote,
    inventoryOn,
    allowedActions: allowedOrderActions(order, orderLines, reader.can),
    lines: detailLines,
    receipts,
  };
}

/** Every release of the order, newest first, with what changed since. */
export async function orderRevisions(reader: OrderReader, orderId: string) {
  const order = await loadOrder(db, reader.workspaceId, orderId);
  const rows = await db
    .select({
      revision: purchaseOrderRevisionTable.revision,
      snapshot: purchaseOrderRevisionTable.snapshot,
      total: purchaseOrderRevisionTable.total,
      reason: purchaseOrderRevisionTable.reason,
      createdAt: purchaseOrderRevisionTable.createdAt,
      createdBy: userTable.name,
    })
    .from(purchaseOrderRevisionTable)
    .leftJoin(userTable, eq(userTable.id, purchaseOrderRevisionTable.createdBy))
    .where(eq(purchaseOrderRevisionTable.orderId, order.id))
    .orderBy(desc(purchaseOrderRevisionTable.revision));
  return rows.map((row, index) => {
    const now = readSnapshot(row.snapshot);
    const earlier = rows[index + 1];
    const before = earlier ? readSnapshot(earlier.snapshot) : null;
    const was = new Map(before?.lines.map((line) => [line.id, line]));
    const still = new Set(now.lines.map((line) => line.id));
    return {
      revision: row.revision,
      reason: row.reason,
      createdAt: row.createdAt,
      createdBy: row.createdBy,
      lineCount: now.lines.length,
      currency: now.currency,
      total: reader.prices ? roundDecimal(row.total, 4) : null,
      changes: before
        ? {
            added: now.lines
              .filter((line) => !was.has(line.id))
              .map((line) => line.itemNumber ?? line.description),
            removed: before.lines
              .filter((line) => !still.has(line.id))
              .map((line) => line.itemNumber ?? line.description),
            quantities: now.lines.flatMap((line) => {
              const old = was.get(line.id);
              return old && compareDecimal(old.quantity, line.quantity) !== 0
                ? [
                    {
                      line: line.itemNumber ?? line.description,
                      from: old.quantity,
                      to: line.quantity,
                    },
                  ]
                : [];
            }),
          }
        : null,
    };
  });
}
