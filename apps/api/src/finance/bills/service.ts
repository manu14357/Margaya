import {
  addDecimal,
  compareDecimal,
  isDecimalString,
  roundDecimal,
} from "@margaya/apps";
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  ne,
  not,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  assertSelfApproval,
  auditSelfApproval,
  type SelfApproved,
  selfApproval,
  writeSelfApproval,
} from "../../approval-policy/self-approval";
import { exchangeRateOn } from "../../costing/exchange";
import { isKnownCurrency } from "../../costing/money";
import db from "../../database";
import {
  inventoryDocumentTable,
  itemTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  recordEventTable,
  type SupplierBillKind,
  type SupplierBillStatus,
  type SupplierCreditReason,
  supplierBillLineTable,
  supplierBillTable,
  supplierReturnTable,
  supplierTable,
  userTable,
} from "../../database/schema";
import { publishEvent } from "../../events";
import { companyCurrency } from "../../item-cost/service";
import { takeNextNumber } from "../../numbering/service";
import { pdfTranslator } from "../../pdf/text";
import type { AppLocale } from "../../project-template/text";
import { currencyDigits } from "../../purchase-order/money";
import { recordEvent } from "../../record-event";
import { isLineTooLarge } from "../../sales/money";
import { escapeLikePattern } from "../../search/like-pattern";
import type { Transaction } from "../../utils/posting";
import { assertReadAt } from "../../utils/read-at";
import { workspaceToday } from "../../utils/timezone";
import { getFinanceSettings } from "../settings";
import { loadTaxCodes, taxForLine } from "../tax-codes";
import {
  type CreditLine,
  creditLinesOfBill,
  creditLinesOfReturn,
  loadReturnToCredit,
  matchCredit,
  signedAmount,
} from "./credits";
import {
  billLineAmount,
  billTotals,
  matchLine,
  negate,
  weightedReceiptPrice,
} from "./math";
import { receiptPieces } from "./receipt-prices";
import {
  BILL_NOT_FOUND,
  SUPPLIER_BILL_RECORD_TYPE,
  SUPPLIER_CREDIT_SEQUENCE,
  type SupplierBillEvent,
  type SupplierBillEventData,
} from "./types";
import { onHiddenProject } from "./visibility";

// Supplier bills: a bill of one supplier against its purchase orders and
// receipts, in one currency. Statuses: draft → matched → approved, or void.
// Any change of a draft or matched bill sends it back to draft; approved and
// void bills never change (void and enter it again). Every write locks the
// bill's row first. Payment is out of scope: `paidOn` is a date a person
// sets. Events carry ids and statuses, never an amount.
//
// A credit from the supplier is the same document of kind credit, with the
// same steps and four eyes; credits.ts holds what is special about it.

export type BillRow = typeof supplierBillTable.$inferSelect;
export type BillLineRow = typeof supplierBillLineTable.$inferSelect;

export type BillCaller = {
  workspaceId: string;
  userId: string;
  /** Projects hidden from the caller: bills on their orders answer 404. */
  hiddenProjectIds: readonly string[];
  /** The language charges taken from an order are written in. */
  locale?: AppLocale;
};

const ORDER_NOT_FOUND = "Purchase order not found";
const CREDIT_REFUSED =
  "The credit does not match what was sent back or billed. Approve it anyway with a reason, or fix the lines.";
const LINE_NOT_FOUND = "Bill line not found";
/** Bills of these statuses count as billed for the match and the tie-out. */
export const COUNTED_STATUSES: SupplierBillStatus[] = ["matched", "approved"];
const MAX_LINES = 500;

const bad = (message: string): never => {
  throw new HTTPException(400, { message });
};
const conflict = (message: string): never => {
  throw new HTTPException(409, { message });
};

function checkedQuantity(value: string, field = "quantity"): string {
  if (!isDecimalString(value) || compareDecimal(value, "0") <= 0) {
    bad(`${field}: a number above 0`);
  }
  return value;
}

function checkedPrice(value: string): string {
  if (!isDecimalString(value) || compareDecimal(value, "0") < 0) {
    bad("unitPrice: zero or more");
  }
  return value;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
function checkedDay(value: string, field: string): string {
  if (!DAY.test(value) || Number.isNaN(Date.parse(value))) {
    bad(`${field}: a date written YYYY-MM-DD`);
  }
  return value;
}

const trimmed = (value: string | null | undefined, max = 2000) => {
  const text = value?.trim() ?? "";
  if (text.length > max) bad(`Text longer than ${max} characters`);
  return text || null;
};

async function publishBill(
  event: SupplierBillEvent,
  bill: BillRow,
  userId: string | null,
  extra: Partial<SupplierBillEventData> = {},
) {
  const data: SupplierBillEventData = {
    workspaceId: bill.workspaceId,
    billId: bill.id,
    number: bill.number,
    supplierId: bill.supplierId,
    userId,
    status: bill.status,
    kind: bill.kind,
    ...extra,
  };
  await publishEvent(event, data);
}

async function history(
  tx: Transaction,
  bill: BillRow,
  action: string,
  userId: string | null,
  changes: Record<string, unknown> = {},
) {
  await recordEvent(tx, {
    workspaceId: bill.workspaceId,
    recordType: SUPPLIER_BILL_RECORD_TYPE,
    recordId: bill.id,
    action,
    actorId: userId,
    changes,
  });
}

// History rows that mean someone changed what the bill says. Matching and
// the status steps are not among them.
const CONTENT_ACTIONS = [
  "updated",
  "lines_added",
  "line_updated",
  "line_removed",
];

/** Whether this person entered the bill or ever changed what it says. */
async function wroteBill(
  executor: typeof db | Transaction,
  bill: BillRow,
  userId: string,
): Promise<boolean> {
  if (bill.createdBy === userId) return true;
  const [change] = await executor
    .select({ id: recordEventTable.id })
    .from(recordEventTable)
    .where(
      and(
        eq(recordEventTable.workspaceId, bill.workspaceId),
        eq(recordEventTable.recordType, SUPPLIER_BILL_RECORD_TYPE),
        eq(recordEventTable.recordId, bill.id),
        eq(recordEventTable.actorId, userId),
        inArray(recordEventTable.action, CONTENT_ACTIONS),
      ),
    )
    .limit(1);
  return Boolean(change);
}

async function assertVisible(
  executor: typeof db | Transaction,
  caller: BillCaller,
  billId: string,
) {
  if (caller.hiddenProjectIds.length === 0) return;
  const [hidden] = await executor
    .select({ id: supplierBillTable.id })
    .from(supplierBillTable)
    .where(
      and(
        eq(supplierBillTable.id, billId),
        onHiddenProject(caller.hiddenProjectIds),
      ),
    )
    .limit(1);
  if (hidden) throw new HTTPException(404, { message: BILL_NOT_FOUND });
}

async function lockBill(
  tx: Transaction,
  caller: BillCaller,
  billId: string,
): Promise<BillRow> {
  const [bill] = await tx
    .select()
    .from(supplierBillTable)
    .where(
      and(
        eq(supplierBillTable.id, billId),
        eq(supplierBillTable.workspaceId, caller.workspaceId),
      ),
    )
    .for("update");
  if (!bill) throw new HTTPException(404, { message: BILL_NOT_FOUND });
  await assertVisible(tx, caller, billId);
  return bill;
}

function assertEditable(bill: BillRow) {
  if (bill.status === "approved") {
    conflict("An approved bill can't change. Void it and enter it again.");
  }
  if (bill.status === "void") conflict("A void bill can't change.");
}

function loadLines(executor: typeof db | Transaction, billId: string) {
  return executor
    .select()
    .from(supplierBillLineTable)
    .where(eq(supplierBillLineTable.billId, billId))
    .orderBy(
      asc(supplierBillLineTable.position),
      asc(supplierBillLineTable.id),
    );
}

async function exchangeRateFor(
  tx: Transaction,
  workspaceId: string,
  currency: string,
  date: string,
): Promise<string | null> {
  if (currency === (await companyCurrency(tx, workspaceId))) return null;
  return exchangeRateOn(tx, {
    workspaceId,
    from: currency,
    to: await companyCurrency(tx, workspaceId),
    date,
  });
}

/**
 * Works the totals out again and saves them; any change of a matched bill
 * sends it back to draft, with its match cleared.
 */
async function saveTotals(
  tx: Transaction,
  bill: BillRow,
  userId: string,
  set: Partial<BillRow> = {},
): Promise<BillRow> {
  const lines = await loadLines(tx, bill.id);
  const totals = billTotals(
    lines.map((line) => ({ ...line, amount: signedAmount(line) })),
    currencyDigits(bill.currency),
  );
  const [saved] = await tx
    .update(supplierBillTable)
    .set({
      ...set,
      subtotal: totals.subtotal,
      taxTotal: totals.taxTotal,
      total: totals.total,
      status: "draft",
      matchResult: null,
      matchedAt: null,
      updatedBy: userId,
      updatedAt: new Date(),
    })
    .where(eq(supplierBillTable.id, bill.id))
    .returning();
  if (bill.status === "matched") {
    await tx
      .update(supplierBillLineTable)
      .set({ matchProblems: null, receiptPrice: null, priceVariance: null })
      .where(eq(supplierBillLineTable.billId, bill.id));
  }
  return saved ?? bill;
}

// --- Order lines a bill can take ------------------------------------------------

type OrderLineForBill = {
  id: string;
  orderId: string;
  orderNumber: string;
  projectId: string | null;
  supplierId: string;
  currency: string;
  status: string;
  itemId: string | null;
  description: string;
  quantity: string;
  receivedQuantity: string;
  unitPrice: string;
  setupPrice: string;
  shippingCost: string;
  taxCodeId: string | null;
  taxRate: string | null;
};

async function loadOrderLinesForBill(
  executor: typeof db | Transaction,
  workspaceId: string,
  where: SQL,
): Promise<OrderLineForBill[]> {
  return executor
    .select({
      id: purchaseOrderLineTable.id,
      orderId: purchaseOrderTable.id,
      orderNumber: purchaseOrderTable.number,
      projectId: purchaseOrderTable.projectId,
      supplierId: purchaseOrderTable.supplierId,
      currency: purchaseOrderTable.currency,
      status: purchaseOrderTable.status,
      itemId: purchaseOrderLineTable.itemId,
      description: purchaseOrderLineTable.description,
      quantity: purchaseOrderLineTable.quantity,
      receivedQuantity: purchaseOrderLineTable.receivedQuantity,
      unitPrice: purchaseOrderLineTable.unitPrice,
      setupPrice: purchaseOrderLineTable.setupPrice,
      shippingCost: purchaseOrderTable.shippingCost,
      taxCodeId: purchaseOrderLineTable.taxCodeId,
      taxRate: purchaseOrderLineTable.taxRate,
    })
    .from(purchaseOrderLineTable)
    .innerJoin(
      purchaseOrderTable,
      eq(purchaseOrderTable.id, purchaseOrderLineTable.orderId),
    )
    .where(and(eq(purchaseOrderTable.workspaceId, workspaceId), where))
    .orderBy(
      asc(purchaseOrderTable.number),
      asc(purchaseOrderLineTable.position),
    );
}

/**
 * What other bills that count hold of each order line, less what credits
 * took off them because it never came. Goods that were sent back stay
 * received and stay billed.
 */
export async function billedQuantities(
  executor: typeof db | Transaction,
  orderLineIds: readonly string[],
  exceptBillId?: string | null,
  statuses: readonly SupplierBillStatus[] = COUNTED_STATUSES,
): Promise<Map<string, string>> {
  if (orderLineIds.length === 0) return new Map();
  const rows = await executor
    .select({
      orderLineId: supplierBillLineTable.orderLineId,
      quantity: sql<string>`trim_scale(sum(case when ${supplierBillTable.kind} = 'credit' then -${supplierBillLineTable.quantity} else ${supplierBillLineTable.quantity} end))::text`,
    })
    .from(supplierBillLineTable)
    .innerJoin(
      supplierBillTable,
      eq(supplierBillTable.id, supplierBillLineTable.billId),
    )
    .where(
      and(
        inArray(supplierBillLineTable.orderLineId, [...orderLineIds]),
        inArray(supplierBillTable.status, [...statuses]),
        or(
          eq(supplierBillTable.kind, "bill"),
          eq(supplierBillLineTable.creditReason, "not_received"),
        ),
        exceptBillId ? ne(supplierBillTable.id, exceptBillId) : undefined,
      ),
    )
    .groupBy(supplierBillLineTable.orderLineId);
  return new Map(
    rows.flatMap((row) =>
      row.orderLineId ? [[row.orderLineId, row.quantity] as const] : [],
    ),
  );
}

/**
 * The supplier's open order lines a new bill can take: released orders and
 * later, item and service lines, with what was received and what other bills
 * hold already. For the "New bill" dialog.
 */
export async function billableOrders(caller: BillCaller, supplierId: string) {
  const lines = await loadOrderLinesForBill(
    db,
    caller.workspaceId,
    and(
      eq(purchaseOrderTable.supplierId, supplierId),
      inArray(purchaseOrderTable.status, [
        "released",
        "partially_received",
        "received",
        "closed",
      ]),
      caller.hiddenProjectIds.length > 0
        ? or(
            sql`${purchaseOrderTable.projectId} is null`,
            notInArray(purchaseOrderTable.projectId, [
              ...caller.hiddenProjectIds,
            ]),
          )
        : undefined,
    ) as SQL,
  );
  const billed = await billedQuantities(
    db,
    lines.map((line) => line.id),
    null,
    ["draft", "matched", "approved"],
  );
  const orders = new Map<
    string,
    {
      id: string;
      number: string;
      currency: string;
      status: string;
      lines: {
        id: string;
        description: string;
        itemId: string | null;
        quantity: string;
        received: string;
        billed: string;
        toBill: string;
      }[];
    }
  >();
  for (const line of lines) {
    const done = billed.get(line.id) ?? "0";
    const left = addDecimal(line.receivedQuantity, negate(done));
    const order = orders.get(line.orderId) ?? {
      id: line.orderId,
      number: line.orderNumber,
      currency: line.currency,
      status: line.status,
      lines: [],
    };
    order.lines.push({
      id: line.id,
      description: line.description,
      itemId: line.itemId,
      quantity: line.quantity,
      received: line.receivedQuantity,
      billed: done,
      toBill: compareDecimal(left, "0") > 0 ? left : "0",
    });
    orders.set(line.orderId, order);
  }
  return {
    orders: [...orders.values()].filter((order) =>
      order.lines.some(
        (line) =>
          compareDecimal(line.toBill, "0") > 0 ||
          compareDecimal(line.received, "0") === 0,
      ),
    ),
  };
}

// --- Create and edit ----------------------------------------------------------------

export type BillLineInput = {
  orderLineId?: string | null;
  receiptId?: string | null;
  description?: string | null;
  quantity: string;
  unitPrice?: string | null;
  taxCodeId?: string | null;
  /** What a credit's line is for; a lower price when left out. */
  creditReason?: SupplierCreditReason | null;
  /** A charge taken from an order keeps the code and rate it had there. */
  keptTax?: Pick<BillLineRow, "taxCodeId" | "taxRate">;
};

function checkedReason(
  bill: BillRow,
  input: BillLineInput,
): SupplierCreditReason | null {
  if (bill.kind === "bill") {
    if (input.creditReason) bad("creditReason: only on a credit");
    return null;
  }
  const reason = input.creditReason ?? "price";
  if (reason === "fee" && input.orderLineId) {
    bad("creditReason: a fee is not for goods of an order");
  }
  return reason;
}

/**
 * One line's stored values, checked against the bill. `keptTax` is the code
 * the line already has: it and its rate stay, also when it was turned off.
 */
async function lineValues(
  tx: Transaction,
  caller: BillCaller,
  bill: BillRow,
  input: BillLineInput,
  orderLine: OrderLineForBill | null,
  keptTax: Pick<BillLineRow, "taxCodeId" | "taxRate"> | null = null,
) {
  const quantity = checkedQuantity(input.quantity);
  const creditReason = checkedReason(bill, input);
  if (orderLine) {
    if (orderLine.supplierId !== bill.supplierId) {
      bad(`${orderLine.orderNumber} is another supplier's order.`);
    }
    if (orderLine.currency !== bill.currency) {
      bad(
        `${orderLine.orderNumber} is in ${orderLine.currency}; the bill is in ${bill.currency}.`,
      );
    }
    if (
      orderLine.projectId &&
      caller.hiddenProjectIds.includes(orderLine.projectId)
    ) {
      throw new HTTPException(404, { message: ORDER_NOT_FOUND });
    }
  }
  if (input.receiptId) {
    if (!orderLine) bad("receiptId: only on a line of an order");
    const [receipt] = await tx
      .select({ id: inventoryDocumentTable.id })
      .from(inventoryDocumentTable)
      .where(
        and(
          eq(inventoryDocumentTable.id, input.receiptId),
          eq(inventoryDocumentTable.workspaceId, caller.workspaceId),
          eq(inventoryDocumentTable.kind, "receipt"),
        ),
      )
      .limit(1);
    if (!receipt) bad("Receipt not found");
  }
  // Without a pick, the code and rate the order was placed with.
  const kept = keptTax ?? (input.taxCodeId === undefined ? orderLine : null);
  const tax = kept
    ? { taxCodeId: kept.taxCodeId, taxRate: kept.taxRate }
    : await taxForLine(
        tx,
        caller.workspaceId,
        input.taxCodeId ?? null,
        "purchase",
      );
  const unitPrice = checkedPrice(
    input.unitPrice ?? orderLine?.unitPrice ?? "0",
  );
  if (isLineTooLarge({ quantity, unitPrice, discountPercent: "0" })) {
    bad("The bill's total is too large");
  }
  const description =
    trimmed(input.description, 500) ?? orderLine?.description ?? "";
  if (!orderLine && !description) bad("description: say what is billed");
  return {
    orderLineId: orderLine?.id ?? null,
    orderId: orderLine?.orderId ?? null,
    receiptId: input.receiptId ?? null,
    itemId: orderLine?.itemId ?? null,
    description,
    quantity,
    unitPrice,
    creditReason,
    ...tax,
    amount: billLineAmount(
      { quantity, unitPrice },
      currencyDigits(bill.currency),
    ),
  };
}

async function orderLineMap(
  tx: Transaction,
  workspaceId: string,
  ids: readonly string[],
) {
  if (ids.length === 0) return new Map<string, OrderLineForBill>();
  const rows = await loadOrderLinesForBill(
    tx,
    workspaceId,
    inArray(purchaseOrderLineTable.id, [...new Set(ids)]),
  );
  return new Map(rows.map((row) => [row.id, row]));
}

async function insertLines(
  tx: Transaction,
  caller: BillCaller,
  bill: BillRow,
  inputs: readonly BillLineInput[],
) {
  const existing = await loadLines(tx, bill.id);
  if (existing.length + inputs.length > MAX_LINES) {
    bad(`A bill holds at most ${MAX_LINES} lines.`);
  }
  const orderLines = await orderLineMap(
    tx,
    caller.workspaceId,
    inputs.flatMap((input) => input.orderLineId ?? []),
  );
  let position = existing.reduce(
    (max, line) => Math.max(max, line.position),
    -1,
  );
  for (const input of inputs) {
    const orderLine = input.orderLineId
      ? (orderLines.get(input.orderLineId) ?? null)
      : null;
    if (input.orderLineId && !orderLine) {
      throw new HTTPException(404, { message: ORDER_NOT_FOUND });
    }
    position += 1;
    await tx.insert(supplierBillLineTable).values({
      workspaceId: caller.workspaceId,
      billId: bill.id,
      position,
      ...(await lineValues(
        tx,
        caller,
        bill,
        input,
        orderLine,
        input.keptTax ?? null,
      )),
    });
  }
}

/**
 * Lines for every received unit of these orders that no bill holds yet, at
 * the order's price and tax code. What an order charges once comes along on
 * its first bill: a line's setup charge and the order's shipping.
 */
async function linesFromReceipts(
  tx: Transaction,
  caller: BillCaller,
  orderIds: readonly string[],
): Promise<BillLineInput[]> {
  if (orderIds.length === 0) return [];
  const lines = await loadOrderLinesForBill(
    tx,
    caller.workspaceId,
    and(inArray(purchaseOrderTable.id, [...orderIds])) as SQL,
  );
  const billed = await billedQuantities(
    tx,
    lines.map((line) => line.id),
    null,
    ["draft", "matched", "approved"],
  );
  const t = pdfTranslator(caller.locale ?? "en-US");
  const inputs: BillLineInput[] = [];
  const billedOrders = new Set(
    lines.flatMap((line) => (billed.has(line.id) ? line.orderId : [])),
  );
  // Order lines come order by order; its shipping follows its lines.
  for (const [index, line] of lines.entries()) {
    const left = addDecimal(
      line.receivedQuantity,
      negate(billed.get(line.id) ?? "0"),
    );
    if (compareDecimal(left, "0") > 0) {
      inputs.push({ orderLineId: line.id, quantity: left });
      if (!billed.has(line.id) && compareDecimal(line.setupPrice, "0") > 0) {
        inputs.push({
          description: t("purchasing:bills.lines.setupCharge", {
            line: line.description,
          }).slice(0, 500),
          quantity: "1",
          unitPrice: line.setupPrice,
          taxCodeId: line.taxCodeId,
          keptTax: line,
        });
      }
    }
    const last = lines[index + 1]?.orderId !== line.orderId;
    const taken = inputs.some(
      (input) =>
        input.orderLineId &&
        lines.some(
          (one) => one.id === input.orderLineId && one.orderId === line.orderId,
        ),
    );
    if (
      last &&
      taken &&
      !billedOrders.has(line.orderId) &&
      compareDecimal(line.shippingCost, "0") > 0
    ) {
      inputs.push({
        description: t("purchasing:bills.lines.shippingCharge", {
          order: line.orderNumber,
        }),
        quantity: "1",
        unitPrice: line.shippingCost,
        taxCodeId: null,
      });
    }
  }
  return inputs;
}

async function assertOrdersUsable(
  tx: Transaction,
  caller: BillCaller,
  supplierId: string,
  orderIds: readonly string[],
): Promise<{ currency: string | null }> {
  if (orderIds.length === 0) return { currency: null };
  const orders = await tx
    .select({
      id: purchaseOrderTable.id,
      number: purchaseOrderTable.number,
      supplierId: purchaseOrderTable.supplierId,
      currency: purchaseOrderTable.currency,
      projectId: purchaseOrderTable.projectId,
    })
    .from(purchaseOrderTable)
    .where(
      and(
        eq(purchaseOrderTable.workspaceId, caller.workspaceId),
        inArray(purchaseOrderTable.id, [...orderIds]),
      ),
    );
  const hidden = new Set(caller.hiddenProjectIds);
  if (
    orders.length !== new Set(orderIds).size ||
    orders.some((order) => order.projectId && hidden.has(order.projectId))
  ) {
    throw new HTTPException(404, { message: ORDER_NOT_FOUND });
  }
  for (const order of orders) {
    if (order.supplierId !== supplierId) {
      bad(`${order.number} is another supplier's order.`);
    }
  }
  const currencies = new Set(orders.map((order) => order.currency));
  if (currencies.size > 1) {
    bad("The orders are in different currencies: bill each on its own.");
  }
  return { currency: orders[0]?.currency ?? null };
}

/** What a credit takes over from the bill or the return it is for. */
async function creditSource(
  tx: Transaction,
  caller: BillCaller,
  input: {
    supplierId: string;
    creditedBillId?: string | null;
    supplierReturnId?: string | null;
  },
): Promise<{
  bill: BillRow | null;
  returnId: string | null;
  currency: string | null;
  lines: CreditLine[];
}> {
  let bill = input.creditedBillId
    ? await billToCredit(tx, caller, input.creditedBillId)
    : null;
  if (bill) assertSameSupplier(bill.supplierId, input.supplierId);
  if (!input.supplierReturnId) {
    if (!bill) return { bill, returnId: null, currency: null, lines: [] };
    const ids = (await loadLines(tx, bill.id)).flatMap(
      (line) => line.orderLineId ?? [],
    );
    const lines = await creditLinesOfBill(tx, bill.id, {
      billed: await billedQuantities(tx, ids, null, [
        "draft",
        "matched",
        "approved",
      ]),
      received: receivedOf(await orderLineMap(tx, caller.workspaceId, ids)),
    });
    return { bill, returnId: null, currency: bill.currency, lines };
  }
  const row = await loadReturnToCredit(
    tx,
    caller.workspaceId,
    input.supplierReturnId,
  );
  assertSameSupplier(row.supplierId, input.supplierId);
  const { currency } = await assertOrdersUsable(
    tx,
    caller,
    row.supplierId,
    row.purchaseOrderId ? [row.purchaseOrderId] : [],
  );
  const { lines, billIds } = await creditLinesOfReturn(tx, row, {
    creditedBillId: bill?.id ?? null,
    locale: caller.locale ?? "en-US",
  });
  // Billed once: that is the bill the supplier credits.
  if (!bill && billIds.length === 1 && billIds[0]) {
    bill = await billToCredit(tx, caller, billIds[0]);
  }
  return {
    bill,
    returnId: row.id,
    currency: bill?.currency ?? currency,
    lines,
  };
}

function assertSameSupplier(ofSource: string, chosen: string) {
  if (ofSource !== chosen) bad("supplierId: the credit is another supplier's");
}

const receivedOf = (lines: Map<string, OrderLineForBill>) =>
  new Map([...lines].map(([id, line]) => [id, line.receivedQuantity]));

async function billToCredit(
  tx: Transaction,
  caller: BillCaller,
  billId: string,
): Promise<BillRow> {
  const bill = await lockBill(tx, caller, billId);
  if (bill.kind !== "bill") bad("creditedBillId: a credit can't be credited");
  if (bill.status !== "approved") {
    conflict(
      "Only an approved bill can be credited. Correct this bill instead.",
    );
  }
  return bill;
}

/** "INV 100" and "inv100" are the same paper. */
const plainReference = (reference: string | null) =>
  reference?.toLowerCase().replace(/\s/g, "") ?? "";

/**
 * The same paper entered twice would be paid twice, and a bill of typed-in
 * lines has no receipt to be matched with. A void one frees its reference.
 */
async function assertNewReference(
  tx: Transaction,
  bill: Pick<BillRow, "workspaceId" | "supplierId" | "kind"> & { id?: string },
  reference: string | null,
) {
  if (!reference) return;
  const [same] = await tx
    .select({ id: supplierBillTable.id })
    .from(supplierBillTable)
    .where(
      and(
        eq(supplierBillTable.workspaceId, bill.workspaceId),
        eq(supplierBillTable.supplierId, bill.supplierId),
        eq(supplierBillTable.kind, bill.kind),
        ne(supplierBillTable.status, "void"),
        sql`regexp_replace(lower(${supplierBillTable.supplierReference}), '\\s', '', 'g') = ${plainReference(reference)}`,
        bill.id ? ne(supplierBillTable.id, bill.id) : undefined,
      ),
    )
    .limit(1);
  if (same) {
    conflict(
      `This supplier's ${bill.kind === "credit" ? "credit" : "bill"} ${reference} was entered already. Void that one first, or correct the reference.`,
    );
  }
}

export async function createBill(
  caller: BillCaller,
  input: {
    supplierId: string;
    supplierReference?: string | null;
    billDate?: string | null;
    dueDate?: string | null;
    notes?: string | null;
    currency?: string | null;
    orderIds?: string[];
    /** A credit from the supplier instead of a bill. */
    kind?: SupplierBillKind;
    /** Of a credit: the approved bill it corrects, the return it answers. */
    creditedBillId?: string | null;
    supplierReturnId?: string | null;
    /** Fill the bill with what the orders received and nobody billed. */
    fromReceipts?: boolean;
    lines?: BillLineInput[];
  },
): Promise<BillRow> {
  const kind = input.kind ?? "bill";
  if (kind === "bill" && (input.creditedBillId || input.supplierReturnId)) {
    bad("kind: only a credit belongs to a bill or a return");
  }
  if (kind === "credit" && (input.orderIds?.length || input.fromReceipts)) {
    bad("orderIds: a credit is taken from a bill or a return");
  }
  const bill = await db.transaction(async (tx) => {
    const source =
      kind === "credit" ? await creditSource(tx, caller, input) : null;
    const [supplier] = await tx
      .select({ id: supplierTable.id, currency: supplierTable.currency })
      .from(supplierTable)
      .where(
        and(
          eq(supplierTable.id, input.supplierId),
          eq(supplierTable.workspaceId, caller.workspaceId),
        ),
      )
      .limit(1);
    if (!supplier) bad("Supplier not found");
    const orderIds = [...new Set(input.orderIds ?? [])];
    const fromOrders = await assertOrdersUsable(
      tx,
      caller,
      input.supplierId,
      orderIds,
    );
    const currency = (
      source?.currency ??
      fromOrders.currency ??
      input.currency ??
      supplier?.currency ??
      (await companyCurrency(tx, caller.workspaceId))
    ).toUpperCase();
    if (!isKnownCurrency(currency)) bad("currency: not a currency code");
    const billDate = input.billDate
      ? checkedDay(input.billDate, "billDate")
      : await workspaceToday(caller.workspaceId, tx);
    const dueDate = input.dueDate ? checkedDay(input.dueDate, "dueDate") : null;
    if (dueDate && dueDate < billDate)
      bad("dueDate: on or after the bill date");
    const number = await takeNextNumber(tx, {
      workspaceId: caller.workspaceId,
      sequenceKey:
        kind === "credit"
          ? SUPPLIER_CREDIT_SEQUENCE
          : SUPPLIER_BILL_RECORD_TYPE,
    });
    // After the number: two people entering the same paper take turns there.
    await assertNewReference(
      tx,
      { workspaceId: caller.workspaceId, supplierId: input.supplierId, kind },
      trimmed(input.supplierReference, 120),
    );
    const [row] = await tx
      .insert(supplierBillTable)
      .values({
        workspaceId: caller.workspaceId,
        number,
        kind,
        creditedBillId: source?.bill?.id ?? null,
        supplierReturnId: source?.returnId ?? null,
        supplierId: input.supplierId,
        supplierReference: trimmed(input.supplierReference, 120),
        billDate,
        dueDate,
        currency,
        // A credit undoes its bill at the rate the bill was booked at.
        exchangeRate:
          source?.bill?.exchangeRate ??
          (await exchangeRateFor(tx, caller.workspaceId, currency, billDate)),
        notes: trimmed(input.notes),
        createdBy: caller.userId,
        updatedBy: caller.userId,
      })
      .returning();
    if (!row) throw new Error("The bill was not saved");
    const given = input.lines ?? [];
    if ((input.fromReceipts ?? given.length === 0) && orderIds.length > 0) {
      await insertLines(
        tx,
        caller,
        row,
        await linesFromReceipts(tx, caller, orderIds),
      );
    }
    const lines = given.length > 0 ? given : (source?.lines ?? []);
    if (lines.length > 0) await insertLines(tx, caller, row, lines);
    await history(tx, row, "created", caller.userId, { number });
    return saveTotals(tx, row, caller.userId);
  });
  await publishBill("supplier_bill.created", bill, caller.userId);
  return bill;
}

export async function updateBill(
  caller: BillCaller,
  billId: string,
  patch: {
    supplierReference?: string | null;
    billDate?: string;
    dueDate?: string | null;
    notes?: string | null;
  },
  /** The bill's updatedAt when the caller read it. */
  readAt?: string,
): Promise<BillRow> {
  const bill = await db.transaction(async (tx) => {
    const current = await lockBill(tx, caller, billId);
    assertReadAt(current, readAt);
    assertEditable(current);
    const billDate =
      patch.billDate !== undefined
        ? checkedDay(patch.billDate, "billDate")
        : current.billDate;
    const dueDate =
      patch.dueDate === undefined
        ? current.dueDate
        : patch.dueDate
          ? checkedDay(patch.dueDate, "dueDate")
          : null;
    if (dueDate && dueDate < billDate)
      bad("dueDate: on or after the bill date");
    const reference = trimmed(patch.supplierReference, 120);
    // Only a reference that changes: bills entered twice before this rule
    // can still be corrected.
    if (
      patch.supplierReference !== undefined &&
      plainReference(reference) !== plainReference(current.supplierReference)
    ) {
      await assertNewReference(tx, current, reference);
    }
    const set: Partial<BillRow> = {
      billDate,
      dueDate,
      ...(patch.supplierReference !== undefined
        ? { supplierReference: reference }
        : {}),
      ...(patch.notes !== undefined ? { notes: trimmed(patch.notes) } : {}),
    };
    if (billDate !== current.billDate && !current.creditedBillId) {
      set.exchangeRate = await exchangeRateFor(
        tx,
        caller.workspaceId,
        current.currency,
        billDate,
      );
    }
    await history(tx, current, "updated", caller.userId, {
      fields: Object.keys(patch).join(", "),
    });
    return saveTotals(tx, current, caller.userId, set);
  });
  await publishBill("supplier_bill.updated", bill, caller.userId);
  return bill;
}

export async function addBillLines(
  caller: BillCaller,
  billId: string,
  input: { lines?: BillLineInput[]; fromOrderIds?: string[] },
): Promise<BillRow> {
  const bill = await db.transaction(async (tx) => {
    const current = await lockBill(tx, caller, billId);
    assertEditable(current);
    const orderIds = [...new Set(input.fromOrderIds ?? [])];
    await assertOrdersUsable(tx, caller, current.supplierId, orderIds);
    const lines = [
      ...(input.lines ?? []),
      ...(await linesFromReceipts(tx, caller, orderIds)),
    ];
    if (lines.length === 0) bad("lines: nothing to add");
    await insertLines(tx, caller, current, lines);
    await history(tx, current, "lines_added", caller.userId, {
      lines: lines.length,
    });
    return saveTotals(tx, current, caller.userId);
  });
  await publishBill("supplier_bill.updated", bill, caller.userId);
  return bill;
}

export async function updateBillLine(
  caller: BillCaller,
  billId: string,
  lineId: string,
  patch: Partial<BillLineInput>,
  /** The bill's updatedAt when the caller read it. */
  readAt?: string,
): Promise<BillRow> {
  const bill = await db.transaction(async (tx) => {
    const current = await lockBill(tx, caller, billId);
    assertReadAt(current, readAt);
    assertEditable(current);
    const [line] = await tx
      .select()
      .from(supplierBillLineTable)
      .where(
        and(
          eq(supplierBillLineTable.id, lineId),
          eq(supplierBillLineTable.billId, billId),
        ),
      )
      .limit(1);
    if (!line) throw new HTTPException(404, { message: LINE_NOT_FOUND });
    const orderLine = line.orderLineId
      ? ((await orderLineMap(tx, caller.workspaceId, [line.orderLineId])).get(
          line.orderLineId,
        ) ?? null)
      : null;
    const values = await lineValues(
      tx,
      caller,
      current,
      {
        orderLineId: line.orderLineId,
        receiptId:
          patch.receiptId !== undefined ? patch.receiptId : line.receiptId,
        description:
          patch.description !== undefined
            ? patch.description
            : line.description,
        quantity: patch.quantity ?? line.quantity,
        unitPrice: patch.unitPrice ?? line.unitPrice,
        taxCodeId: patch.taxCodeId,
        creditReason: patch.creditReason ?? line.creditReason,
      },
      orderLine,
      // A code not changed keeps the rate the line was given.
      patch.taxCodeId === undefined || patch.taxCodeId === line.taxCodeId
        ? line
        : null,
    );
    await tx
      .update(supplierBillLineTable)
      .set({
        ...values,
        orderLineId: line.orderLineId,
        orderId: line.orderId,
        itemId: line.itemId,
        updatedAt: new Date(),
      })
      .where(eq(supplierBillLineTable.id, lineId));
    await history(tx, current, "line_updated", caller.userId, {
      line: values.description,
    });
    return saveTotals(tx, current, caller.userId);
  });
  await publishBill("supplier_bill.updated", bill, caller.userId);
  return bill;
}

export async function deleteBillLine(
  caller: BillCaller,
  billId: string,
  lineId: string,
): Promise<BillRow> {
  const bill = await db.transaction(async (tx) => {
    const current = await lockBill(tx, caller, billId);
    assertEditable(current);
    const [gone] = await tx
      .delete(supplierBillLineTable)
      .where(
        and(
          eq(supplierBillLineTable.id, lineId),
          eq(supplierBillLineTable.billId, billId),
        ),
      )
      .returning({
        id: supplierBillLineTable.id,
        description: supplierBillLineTable.description,
      });
    if (!gone) throw new HTTPException(404, { message: LINE_NOT_FOUND });
    await history(tx, current, "line_removed", caller.userId, {
      line: gone.description,
    });
    return saveTotals(tx, current, caller.userId);
  });
  await publishBill("supplier_bill.updated", bill, caller.userId);
  return bill;
}

// --- Match, approve, paid, void ---------------------------------------------------------

/**
 * Locks the orders of a bill and the order lines it bills, so two bills on
 * one order line are matched one after the other. Orders come first, in id
 * order: every change of an order and every receipt locks its one order
 * before its lines, so they and a match take turns and can't deadlock. "No
 * key update" keeps out those changes, but not a new bill line, which only
 * refers to the order line.
 */
async function lockBilledOrders(tx: Transaction, lines: BillLineRow[]) {
  const orderIds = [...new Set(lines.flatMap((line) => line.orderId ?? []))];
  const lineIds = [...new Set(lines.flatMap((line) => line.orderLineId ?? []))];
  if (orderIds.length > 0) {
    await tx
      .select({ id: purchaseOrderTable.id })
      .from(purchaseOrderTable)
      .where(inArray(purchaseOrderTable.id, orderIds))
      .orderBy(asc(purchaseOrderTable.id))
      .for("no key update");
  }
  if (lineIds.length > 0) {
    await tx
      .select({ id: purchaseOrderLineTable.id })
      .from(purchaseOrderLineTable)
      .where(inArray(purchaseOrderLineTable.id, lineIds))
      .orderBy(asc(purchaseOrderLineTable.id))
      .for("no key update");
  }
}

/**
 * Matches every line against its order and receipts and saves the result
 * on the lines and the bill. Lines without an order (charges) always match;
 * a line whose order line was taken off its order doesn't. Returns the
 * saved bill.
 */
async function runMatch(tx: Transaction, bill: BillRow): Promise<BillRow> {
  await lockBilledOrders(tx, await loadLines(tx, bill.id));
  // Read again: an order may have dropped a line while this waited.
  const lines = await loadLines(tx, bill.id);
  if (lines.length === 0) bad("Add a line before matching the bill.");
  const settings = await getFinanceSettings(bill.workspaceId, tx);
  const digits = currencyDigits(bill.currency);
  const orderLineIds = lines.flatMap((line) => line.orderLineId ?? []);
  const orderLines = await orderLineMap(tx, bill.workspaceId, orderLineIds);
  const elsewhere = await billedQuantities(tx, orderLineIds, bill.id);
  const pieces = await receiptPieces(tx, bill.workspaceId, orderLineIds);
  const priceOf = (orderLine: OrderLineForBill, receiptId: string | null) =>
    weightedReceiptPrice(
      pieces
        .filter(
          (piece) =>
            piece.orderLineId === orderLine.id &&
            (!receiptId || piece.documentId === receiptId),
        )
        .map((piece) => ({
          quantity: piece.quantity,
          unitPrice: piece.unitPrice ?? orderLine.unitPrice,
        })),
      orderLine.unitPrice,
    );
  if (bill.kind === "credit") {
    if (compareDecimal(bill.total, "0") <= 0) {
      bad("The credit must come to more than zero.");
    }
    const matches = await matchCredit(tx, bill, lines, {
      billed: elsewhere,
      received: receivedOf(orderLines),
      receiptPrice: (id) => {
        const orderLine = orderLines.get(id);
        return orderLine ? priceOf(orderLine, null) : null;
      },
      round: (value) => roundDecimal(value, digits),
    });
    for (const [lineId, { problems, ...match }] of matches) {
      await tx
        .update(supplierBillLineTable)
        .set({ matchProblems: problems, ...match })
        .where(eq(supplierBillLineTable.id, lineId));
    }
    return saveMatch(
      tx,
      bill,
      [...matches.values()].some((match) => match.problems.length > 0),
    );
  }
  const receiptIds = lines.flatMap((line) => line.receiptId ?? []);
  const receipts = receiptIds.length
    ? await tx
        .select({
          id: inventoryDocumentTable.id,
          status: inventoryDocumentTable.status,
          sourceId: inventoryDocumentTable.sourceId,
        })
        .from(inventoryDocumentTable)
        .where(inArray(inventoryDocumentTable.id, receiptIds))
    : [];
  const receiptById = new Map(receipts.map((row) => [row.id, row]));
  // Two lines of this bill on one order line count together.
  const onThisBill = new Map<string, string>();
  let mismatch = false;
  for (const line of lines) {
    const orderLine = line.orderLineId
      ? orderLines.get(line.orderLineId)
      : undefined;
    if (!orderLine) {
      // Only a line nothing arrived on can be taken off an order.
      const dropped = line.orderId !== null;
      if (dropped) mismatch = true;
      await tx
        .update(supplierBillLineTable)
        .set({
          matchProblems: dropped ? [{ code: "not_received" }] : [],
          receiptPrice: null,
          priceVariance: null,
        })
        .where(eq(supplierBillLineTable.id, line.id));
      continue;
    }
    const receipt = line.receiptId ? receiptById.get(line.receiptId) : null;
    const receiptProblem = !line.receiptId
      ? null
      : !receipt || receipt.sourceId !== orderLine.orderId
        ? ("receipt_other_order" as const)
        : receipt.status !== "posted"
          ? ("receipt_voided" as const)
          : null;
    const receiptPrice = priceOf(orderLine, line.receiptId);
    const before = onThisBill.get(orderLine.id) ?? "0";
    onThisBill.set(orderLine.id, addDecimal(before, line.quantity));
    const result = matchLine({
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      ordered: orderLine.quantity,
      received: orderLine.receivedQuantity,
      orderPrice: orderLine.unitPrice,
      billedElsewhere: addDecimal(elsewhere.get(orderLine.id) ?? "0", before),
      receiptPrice,
      receiptProblem,
      pricePct: settings.billPriceTolerancePct,
      quantityPct: settings.billQuantityTolerancePct,
      digits,
    });
    if (result.problems.length > 0) mismatch = true;
    await tx
      .update(supplierBillLineTable)
      .set({
        matchProblems: result.problems,
        receiptPrice: result.receiptPrice,
        priceVariance: result.priceVariance,
      })
      .where(eq(supplierBillLineTable.id, line.id));
  }
  return saveMatch(tx, bill, mismatch);
}

async function saveMatch(
  tx: Transaction,
  bill: BillRow,
  mismatch: boolean,
): Promise<BillRow> {
  const [saved] = await tx
    .update(supplierBillTable)
    .set({
      status: bill.status === "draft" ? "matched" : bill.status,
      matchResult: mismatch ? "mismatch" : "ok",
      matchedAt: new Date(),
    })
    .where(eq(supplierBillTable.id, bill.id))
    .returning();
  return saved ?? bill;
}

export async function matchBill(
  caller: BillCaller,
  billId: string,
): Promise<BillRow> {
  let from = "draft";
  const bill = await db.transaction(async (tx) => {
    const current = await lockBill(tx, caller, billId);
    assertEditable(current);
    from = current.status;
    const saved = await runMatch(tx, current);
    await history(tx, saved, "matched", caller.userId, {
      result: saved.matchResult,
    });
    return saved;
  });
  await publishBill("supplier_bill.matched", bill, caller.userId, {
    from,
    matchResult: bill.matchResult,
  });
  return bill;
}

export const SELF_APPROVAL_MESSAGE =
  "Ask someone else: you can't approve a bill you entered or changed.";

const APPROVE_BILLS = {
  needed: { supplier_bill: ["approve"] },
  signatureKind: "supplier_bill",
} as const;

const approvedAlone = (bill: BillRow): SelfApproved => ({
  workspaceId: bill.workspaceId,
  recordType: SUPPLIER_BILL_RECORD_TYPE,
  recordId: bill.id,
  label: bill.number,
});

/**
 * What a signature on an approval covers: the bill and its lines as they
 * were approved, and the reason when it was approved over a mismatch.
 */
export function billSignatureContent(bill: BillRow, lines: BillLineRow[]) {
  return {
    number: bill.number,
    kind: bill.kind,
    supplierId: bill.supplierId,
    supplierReference: bill.supplierReference,
    billDate: bill.billDate,
    dueDate: bill.dueDate,
    currency: bill.currency,
    subtotal: bill.subtotal,
    taxTotal: bill.taxTotal,
    total: bill.total,
    matchResult: bill.matchResult,
    overrideReason: bill.overrideReason,
    lines: lines.map((line) => ({
      id: line.id,
      orderLineId: line.orderLineId,
      receiptId: line.receiptId,
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      taxCodeId: line.taxCodeId,
      taxRate: line.taxRate,
      amount: line.amount,
      creditReason: line.creditReason,
    })),
  };
}

/**
 * Approves a bill: matches it again first. Four eyes: never by someone who
 * entered the bill or changed what it says, unless nobody else in the
 * workspace may approve bills (approval-policy/self-approval.ts). A mismatch needs a reason, given
 * by someone with supplier_bill:approve (the route's right), and is kept as
 * an override. `sign` runs before the commit with what was approved, read
 * under the bill's lock.
 */
export async function approveBill(
  caller: BillCaller,
  billId: string,
  input: {
    overrideReason?: string | null;
    sign?: (
      tx: Transaction,
      content: ReturnType<typeof billSignatureContent>,
    ) => Promise<void>;
  },
): Promise<BillRow> {
  let from = "draft";
  let overridden = false;
  let alone = false;
  const bill = await db.transaction(async (tx) => {
    const current = await lockBill(tx, caller, billId);
    assertEditable(current);
    alone = await wroteBill(tx, current, caller.userId);
    if (alone) {
      await assertSelfApproval(tx, {
        workspaceId: caller.workspaceId,
        userId: caller.userId,
        ...APPROVE_BILLS,
        refusal: SELF_APPROVAL_MESSAGE,
      });
      await writeSelfApproval(tx, approvedAlone(current), caller.userId);
    }
    from = current.status;
    const matched = await runMatch(tx, current);
    const reason = trimmed(input.overrideReason, 500);
    if (matched.matchResult === "mismatch" && !reason) {
      throw new HTTPException(409, {
        message:
          current.kind === "credit"
            ? CREDIT_REFUSED
            : "The bill does not match its orders and receipts. Approve it anyway with a reason, or fix the lines.",
      });
    }
    overridden = matched.matchResult === "mismatch";
    const [saved] = await tx
      .update(supplierBillTable)
      .set({
        status: "approved",
        approvedBy: caller.userId,
        approvedAt: new Date(),
        overrideReason: overridden ? reason : null,
        overrideBy: overridden ? caller.userId : null,
        updatedBy: caller.userId,
        updatedAt: new Date(),
      })
      .where(eq(supplierBillTable.id, billId))
      .returning();
    if (!saved) throw new Error("The bill was not saved");
    await history(
      tx,
      saved,
      overridden ? "approved_override" : "approved",
      caller.userId,
      {
        ...(overridden ? { reason } : {}),
      },
    );
    await input.sign?.(
      tx,
      billSignatureContent(saved, await loadLines(tx, billId)),
    );
    return saved;
  });
  await publishBill("supplier_bill.approved", bill, caller.userId, {
    from,
    matchResult: bill.matchResult,
    overridden,
  });
  if (alone) await auditSelfApproval(approvedAlone(bill), caller.userId);
  return bill;
}

/** The day the bill was paid, or null to clear it. Approved bills only. */
export async function markBillPaid(
  caller: BillCaller,
  billId: string,
  paidOn: string | null,
): Promise<BillRow> {
  const bill = await db.transaction(async (tx) => {
    const current = await lockBill(tx, caller, billId);
    if (current.status !== "approved") {
      conflict("Only an approved bill can be marked paid.");
    }
    const day = paidOn ? checkedDay(paidOn, "paidOn") : null;
    if (day && day > (await workspaceToday(caller.workspaceId, tx))) {
      bad("paidOn: not a day still to come");
    }
    const [saved] = await tx
      .update(supplierBillTable)
      .set({
        paidOn: day,
        paidMarkedBy: day ? caller.userId : null,
        updatedBy: caller.userId,
        updatedAt: new Date(),
      })
      .where(eq(supplierBillTable.id, billId))
      .returning();
    if (!saved) throw new Error("The bill was not saved");
    await history(
      tx,
      saved,
      day ? "marked_paid" : "paid_cleared",
      caller.userId,
      {
        ...(day ? { paidOn: day } : {}),
      },
    );
    return saved;
  });
  await publishBill("supplier_bill.paid", bill, caller.userId, {
    paid: bill.paidOn !== null,
  });
  return bill;
}

export async function voidBill(
  caller: BillCaller,
  billId: string,
  reason: string,
): Promise<BillRow> {
  const why = trimmed(reason, 500);
  if (!why) bad("reason: say why the bill is void");
  let from = "draft";
  const bill = await db.transaction(async (tx) => {
    const current = await lockBill(tx, caller, billId);
    if (current.status === "void") conflict("The bill is void already.");
    if (current.paidOn)
      conflict("Clear the paid date before voiding the bill.");
    const [credit] = await tx
      .select({ number: supplierBillTable.number })
      .from(supplierBillTable)
      .where(
        and(
          eq(supplierBillTable.creditedBillId, billId),
          ne(supplierBillTable.status, "void"),
        ),
      )
      .limit(1);
    if (credit) {
      conflict(`${credit.number} credits this bill. Void the credit first.`);
    }
    from = current.status;
    const [saved] = await tx
      .update(supplierBillTable)
      .set({
        status: "void",
        voidedBy: caller.userId,
        voidedAt: new Date(),
        voidReason: why,
        updatedBy: caller.userId,
        updatedAt: new Date(),
      })
      .where(eq(supplierBillTable.id, billId))
      .returning();
    if (!saved) throw new Error("The bill was not saved");
    await history(tx, saved, "voided", caller.userId, { reason: why });
    return saved;
  });
  await publishBill("supplier_bill.voided", bill, caller.userId, { from });
  return bill;
}

// --- Reads --------------------------------------------------------------------------

const PAGE = 50;

export type BillFilter = {
  status?: SupplierBillStatus;
  supplierId?: string;
  q?: string;
  unpaid?: boolean;
  kind?: SupplierBillKind;
  supplierReturnId?: string;
};

/** The bills a filter finds; the query joins the supplier. */
export function billConditions(caller: BillCaller, query: BillFilter) {
  const hidden = caller.hiddenProjectIds;
  return and(
    eq(supplierBillTable.workspaceId, caller.workspaceId),
    query.status ? eq(supplierBillTable.status, query.status) : undefined,
    query.kind ? eq(supplierBillTable.kind, query.kind) : undefined,
    query.supplierReturnId
      ? eq(supplierBillTable.supplierReturnId, query.supplierReturnId)
      : undefined,
    query.supplierId
      ? eq(supplierBillTable.supplierId, query.supplierId)
      : undefined,
    query.unpaid
      ? and(
          eq(supplierBillTable.status, "approved"),
          sql`${supplierBillTable.paidOn} is null`,
        )
      : undefined,
    query.q
      ? or(
          ilike(supplierBillTable.number, `%${escapeLikePattern(query.q)}%`),
          ilike(
            supplierBillTable.supplierReference,
            `%${escapeLikePattern(query.q)}%`,
          ),
          ilike(supplierTable.name, `%${escapeLikePattern(query.q)}%`),
        )
      : undefined,
    hidden.length > 0 ? not(onHiddenProject(hidden)) : undefined,
  );
}

export async function listBills(
  caller: BillCaller,
  query: BillFilter & { offset?: number },
) {
  const where = billConditions(caller, query);
  const offset = Math.max(0, query.offset ?? 0);
  const rows = await db
    .select({
      id: supplierBillTable.id,
      kind: supplierBillTable.kind,
      number: supplierBillTable.number,
      supplierId: supplierBillTable.supplierId,
      supplierName: supplierTable.name,
      supplierReference: supplierBillTable.supplierReference,
      status: supplierBillTable.status,
      matchResult: supplierBillTable.matchResult,
      billDate: supplierBillTable.billDate,
      dueDate: supplierBillTable.dueDate,
      paidOn: supplierBillTable.paidOn,
      currency: supplierBillTable.currency,
      total: supplierBillTable.total,
      createdAt: supplierBillTable.createdAt,
    })
    .from(supplierBillTable)
    .innerJoin(
      supplierTable,
      eq(supplierTable.id, supplierBillTable.supplierId),
    )
    .where(where)
    .orderBy(
      desc(supplierBillTable.billDate),
      desc(supplierBillTable.createdAt),
    )
    .limit(PAGE + 1)
    .offset(offset);
  return {
    bills: rows.slice(0, PAGE),
    nextOffset: rows.length > PAGE ? offset + PAGE : null,
    owed: query.unpaid ? await owedTotals(where) : [],
  };
}

/** What the unpaid bills of a list come to, less the credits not used yet. */
async function owedTotals(where: SQL | undefined) {
  const rows = await db
    .select({
      currency: supplierBillTable.currency,
      bills: sql<string>`trim_scale(coalesce(sum(${supplierBillTable.total}) filter (where ${supplierBillTable.kind} = 'bill'), 0))::text`,
      credits: sql<string>`trim_scale(coalesce(sum(${supplierBillTable.total}) filter (where ${supplierBillTable.kind} = 'credit'), 0))::text`,
    })
    .from(supplierBillTable)
    .innerJoin(
      supplierTable,
      eq(supplierTable.id, supplierBillTable.supplierId),
    )
    .where(where)
    .groupBy(supplierBillTable.currency)
    .orderBy(asc(supplierBillTable.currency));
  return rows.map((row) => ({
    ...row,
    total: addDecimal(row.bills, negate(row.credits)),
  }));
}

export async function billDetail(caller: BillCaller, billId: string) {
  const [bill] = await db
    .select({
      bill: supplierBillTable,
      supplierName: supplierTable.name,
    })
    .from(supplierBillTable)
    .innerJoin(
      supplierTable,
      eq(supplierTable.id, supplierBillTable.supplierId),
    )
    .where(
      and(
        eq(supplierBillTable.id, billId),
        eq(supplierBillTable.workspaceId, caller.workspaceId),
      ),
    )
    .limit(1);
  if (!bill) throw new HTTPException(404, { message: BILL_NOT_FOUND });
  await assertVisible(db, caller, billId);
  const ownBill = await wroteBill(db, bill.bill, caller.userId);
  const lines = await db
    .select({
      line: supplierBillLineTable,
      orderNumber: purchaseOrderTable.number,
      receiptNumber: inventoryDocumentTable.number,
      itemNumber: itemTable.number,
      itemName: itemTable.name,
    })
    .from(supplierBillLineTable)
    .leftJoin(
      purchaseOrderTable,
      eq(purchaseOrderTable.id, supplierBillLineTable.orderId),
    )
    .leftJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, supplierBillLineTable.receiptId),
    )
    .leftJoin(itemTable, eq(itemTable.id, supplierBillLineTable.itemId))
    .where(eq(supplierBillLineTable.billId, billId))
    .orderBy(
      asc(supplierBillLineTable.position),
      asc(supplierBillLineTable.id),
    );
  const codes = await loadTaxCodes(
    db,
    caller.workspaceId,
    lines.flatMap((row) => row.line.taxCodeId ?? []),
  );
  const totals = billTotals(
    lines.map(({ line }) => ({ ...line, amount: signedAmount(line) })),
    currencyDigits(bill.bill.currency),
  );
  const links = await creditLinks(caller, bill.bill);
  const people = [
    bill.bill.approvedBy,
    bill.bill.overrideBy,
    bill.bill.voidedBy,
    bill.bill.paidMarkedBy,
    bill.bill.createdBy,
  ].flatMap((id) => id ?? []);
  const names = people.length
    ? new Map(
        (
          await db
            .select({ id: userTable.id, name: userTable.name })
            .from(userTable)
            .where(inArray(userTable.id, people))
        ).map((row) => [row.id, row.name]),
      )
    : new Map<string, string>();
  const name = (id: string | null) => (id ? (names.get(id) ?? null) : null);
  const company = await companyCurrency(db, caller.workspaceId);
  const b = bill.bill;
  return {
    id: b.id,
    kind: b.kind,
    ...links,
    number: b.number,
    supplierId: b.supplierId,
    supplierName: bill.supplierName,
    supplierReference: b.supplierReference,
    status: b.status,
    billDate: b.billDate,
    dueDate: b.dueDate,
    currency: b.currency,
    companyCurrency: company,
    exchangeRate: b.exchangeRate,
    subtotal: b.subtotal,
    taxTotal: b.taxTotal,
    total: b.total,
    taxes: totals.taxes.map((tax) => ({
      ...tax,
      code: codes.get(tax.taxCodeId)?.code ?? null,
    })),
    priceVariance: lines.reduce(
      (sum, row) => addDecimal(sum, row.line.priceVariance ?? "0"),
      "0",
    ),
    matchResult: b.matchResult,
    matchedAt: b.matchedAt,
    overrideReason: b.overrideReason,
    overrideByName: name(b.overrideBy),
    approvedAt: b.approvedAt,
    approvedByName: name(b.approvedBy),
    paidOn: b.paidOn,
    paidMarkedByName: name(b.paidMarkedBy),
    voidedAt: b.voidedAt,
    voidedByName: name(b.voidedBy),
    voidReason: b.voidReason,
    notes: b.notes,
    createdAt: b.createdAt,
    createdByName: name(b.createdBy),
    ownBill,
    selfApproval:
      ownBill && (b.status === "draft" || b.status === "matched")
        ? await selfApproval(db, {
            workspaceId: b.workspaceId,
            userId: caller.userId,
            ...APPROVE_BILLS,
          })
        : null,
    updatedAt: b.updatedAt,
    lines: lines.map(({ line, ...row }) => ({
      id: line.id,
      position: line.position,
      orderLineId: line.orderLineId,
      orderId: line.orderId,
      orderNumber: row.orderNumber,
      receiptId: line.receiptId,
      receiptNumber: row.receiptNumber,
      itemId: line.itemId,
      itemNumber: row.itemNumber,
      itemName: row.itemName,
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      taxCodeId: line.taxCodeId,
      taxCode: line.taxCodeId
        ? (codes.get(line.taxCodeId)?.code ?? null)
        : null,
      taxRate: line.taxRate,
      amount: line.amount,
      creditReason: line.creditReason,
      receiptPrice: line.receiptPrice,
      priceVariance: line.priceVariance,
      matchProblems: line.matchProblems,
    })),
  };
}

/** The other side of a credit: its bill and return, or a bill's credits. */
async function creditLinks(caller: BillCaller, bill: BillRow) {
  const [creditedBill] = bill.creditedBillId
    ? await db
        .select({ id: supplierBillTable.id, number: supplierBillTable.number })
        .from(supplierBillTable)
        .where(eq(supplierBillTable.id, bill.creditedBillId))
    : [];
  const [supplierReturn] = bill.supplierReturnId
    ? await db
        .select({
          id: supplierReturnTable.id,
          number: supplierReturnTable.number,
        })
        .from(supplierReturnTable)
        .where(eq(supplierReturnTable.id, bill.supplierReturnId))
    : [];
  const { hiddenProjectIds } = caller;
  const all =
    bill.kind === "bill"
      ? await db
          .select({
            id: supplierBillTable.id,
            number: supplierBillTable.number,
            status: supplierBillTable.status,
            total: supplierBillTable.total,
            hidden: hiddenProjectIds.length
              ? sql<boolean>`${onHiddenProject(hiddenProjectIds)}`
              : sql<boolean>`false`,
          })
          .from(supplierBillTable)
          .where(
            and(
              eq(supplierBillTable.creditedBillId, bill.id),
              ne(supplierBillTable.status, "void"),
            ),
          )
          .orderBy(asc(supplierBillTable.createdAt))
      : [];
  const approved = (rows: typeof all) =>
    rows
      .filter((credit) => credit.status === "approved")
      .reduce((sum, credit) => addDecimal(sum, credit.total), "0");
  return {
    creditedBill: creditedBill ?? null,
    supplierReturn: supplierReturn ?? null,
    credits: all.flatMap(({ hidden, ...credit }) => (hidden ? [] : [credit])),
    /** On projects the caller can't see: only what they take off `toPay`. */
    otherCredits: approved(all.filter((credit) => credit.hidden)),
    /** What is left to pay once the approved credits are taken off. */
    toPay: addDecimal(bill.total, negate(approved(all))),
  };
}

/** Receipts of a bill's orders, for the line editor's receipt picker. */
export async function billReceipts(caller: BillCaller, billId: string) {
  await billDetail(caller, billId);
  const orderIds = (
    await db
      .selectDistinct({ orderId: supplierBillLineTable.orderId })
      .from(supplierBillLineTable)
      .where(eq(supplierBillLineTable.billId, billId))
  ).flatMap((row) => row.orderId ?? []);
  if (orderIds.length === 0) return { receipts: [] };
  const receipts = await db
    .select({
      id: inventoryDocumentTable.id,
      number: inventoryDocumentTable.number,
      orderId: inventoryDocumentTable.sourceId,
      postingDate: inventoryDocumentTable.postingDate,
      status: inventoryDocumentTable.status,
    })
    .from(inventoryDocumentTable)
    .where(
      and(
        eq(inventoryDocumentTable.workspaceId, caller.workspaceId),
        eq(inventoryDocumentTable.kind, "receipt"),
        eq(inventoryDocumentTable.sourceType, "purchase_order"),
        inArray(inventoryDocumentTable.sourceId, orderIds),
      ),
    )
    .orderBy(desc(inventoryDocumentTable.postingDate));
  return { receipts };
}
