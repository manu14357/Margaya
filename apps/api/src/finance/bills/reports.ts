import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, desc, eq, gte, lte, notInArray, or, sql } from "drizzle-orm";
import db from "../../database";
import {
  itemTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  supplierBillLineTable,
  supplierBillTable,
  supplierTable,
} from "../../database/schema";
import { companyCurrency } from "../../item-cost/service";
import { currencyDigits } from "../../purchase-order/money";
import { inCompanyCurrency, tieOutLine, weightedReceiptPrice } from "./math";
import { receiptPieces } from "./receipt-prices";
import { type BillCaller, billedQuantities } from "./service";

// Two reports over bills: the tie-out (what was received and not billed,
// what was billed and not received) and the purchase price variance (the
// bill price against the receipt price, on approved bills). Both answer
// money only to their routes' readers (supplier_bill:read; cost:read).

const MAX_ROWS = 500;

type CurrencyTotals = {
  currency: string;
  receivedValue: string;
  billedValue: string;
  openReceipts: string;
  billsAhead: string;
};

/**
 * Every order line with something received or billed that does not even
 * out, valued at the receipt price. Per currency, the totals add up:
 * received − billed = open receipts − bills ahead.
 */
export async function tieOut(
  caller: BillCaller,
  query: { supplierId?: string },
) {
  const hidden = caller.hiddenProjectIds;
  const lines = await db
    .select({
      id: purchaseOrderLineTable.id,
      orderId: purchaseOrderTable.id,
      orderNumber: purchaseOrderTable.number,
      supplierId: purchaseOrderTable.supplierId,
      supplierName: supplierTable.name,
      currency: purchaseOrderTable.currency,
      description: purchaseOrderLineTable.description,
      itemNumber: itemTable.number,
      received: purchaseOrderLineTable.receivedQuantity,
      unitPrice: purchaseOrderLineTable.unitPrice,
    })
    .from(purchaseOrderLineTable)
    .innerJoin(
      purchaseOrderTable,
      eq(purchaseOrderTable.id, purchaseOrderLineTable.orderId),
    )
    .innerJoin(
      supplierTable,
      eq(supplierTable.id, purchaseOrderTable.supplierId),
    )
    .leftJoin(itemTable, eq(itemTable.id, purchaseOrderLineTable.itemId))
    .where(
      and(
        eq(purchaseOrderTable.workspaceId, caller.workspaceId),
        query.supplierId
          ? eq(purchaseOrderTable.supplierId, query.supplierId)
          : undefined,
        hidden.length > 0
          ? or(
              sql`${purchaseOrderTable.projectId} is null`,
              notInArray(purchaseOrderTable.projectId, [...hidden]),
            )
          : undefined,
        or(
          sql`${purchaseOrderLineTable.receivedQuantity} > 0`,
          sql`exists (select 1 from ${supplierBillLineTable} l join ${supplierBillTable} b on b.id = l.bill_id where l.order_line_id = ${purchaseOrderLineTable.id} and b.status in ('matched', 'approved'))`,
        ),
      ),
    )
    .orderBy(desc(purchaseOrderTable.number));
  const ids = lines.map((line) => line.id);
  const [billed, pieces] = await Promise.all([
    billedQuantities(db, ids),
    receiptPieces(db, caller.workspaceId, ids),
  ]);
  const totals = new Map<string, CurrencyTotals>();
  const rows = [];
  for (const line of lines) {
    const billedQuantity = billed.get(line.id) ?? "0";
    const receiptPrice = weightedReceiptPrice(
      pieces
        .filter((piece) => piece.orderLineId === line.id)
        .map((piece) => ({
          quantity: piece.quantity,
          unitPrice: piece.unitPrice ?? line.unitPrice,
        })),
      line.unitPrice,
    );
    const figures = tieOutLine(
      { received: line.received, billed: billedQuantity, receiptPrice },
      currencyDigits(line.currency),
    );
    if (
      compareDecimal(figures.openReceipts, "0") === 0 &&
      compareDecimal(figures.billsAhead, "0") === 0
    ) {
      continue;
    }
    const total = totals.get(line.currency) ?? {
      currency: line.currency,
      receivedValue: "0",
      billedValue: "0",
      openReceipts: "0",
      billsAhead: "0",
    };
    total.receivedValue = addDecimal(
      total.receivedValue,
      figures.receivedValue,
    );
    total.billedValue = addDecimal(total.billedValue, figures.billedValue);
    total.openReceipts = addDecimal(total.openReceipts, figures.openReceipts);
    total.billsAhead = addDecimal(total.billsAhead, figures.billsAhead);
    totals.set(line.currency, total);
    if (rows.length < MAX_ROWS) {
      rows.push({
        orderLineId: line.id,
        orderId: line.orderId,
        orderNumber: line.orderNumber,
        supplierId: line.supplierId,
        supplierName: line.supplierName,
        currency: line.currency,
        description: line.description,
        itemNumber: line.itemNumber,
        received: line.received,
        billed: billedQuantity,
        receiptPrice,
        ...figures,
      });
    }
  }
  return {
    rows,
    truncated: rows.length >= MAX_ROWS,
    totals: [...totals.values()],
  };
}

/**
 * The price variance of approved bills dated in the range: per line, the
 * bill price against the receipt price on the received units, also in the
 * company currency through the bill's own rate (null when it had none).
 */
export async function priceVariance(
  caller: BillCaller,
  query: { from?: string; to?: string; supplierId?: string; itemId?: string },
) {
  const hidden = caller.hiddenProjectIds;
  const company = await companyCurrency(db, caller.workspaceId);
  const digits = currencyDigits(company);
  const rows = await db
    .select({
      lineId: supplierBillLineTable.id,
      billId: supplierBillTable.id,
      billNumber: supplierBillTable.number,
      billDate: supplierBillTable.billDate,
      supplierId: supplierBillTable.supplierId,
      supplierName: supplierTable.name,
      currency: supplierBillTable.currency,
      exchangeRate: supplierBillTable.exchangeRate,
      orderNumber: purchaseOrderTable.number,
      itemId: supplierBillLineTable.itemId,
      itemNumber: itemTable.number,
      itemName: itemTable.name,
      description: supplierBillLineTable.description,
      quantity: supplierBillLineTable.quantity,
      unitPrice: supplierBillLineTable.unitPrice,
      receiptPrice: supplierBillLineTable.receiptPrice,
      priceVariance: supplierBillLineTable.priceVariance,
    })
    .from(supplierBillLineTable)
    .innerJoin(
      supplierBillTable,
      eq(supplierBillTable.id, supplierBillLineTable.billId),
    )
    .innerJoin(
      supplierTable,
      eq(supplierTable.id, supplierBillTable.supplierId),
    )
    .leftJoin(
      purchaseOrderTable,
      eq(purchaseOrderTable.id, supplierBillLineTable.orderId),
    )
    .leftJoin(itemTable, eq(itemTable.id, supplierBillLineTable.itemId))
    .where(
      and(
        eq(supplierBillTable.workspaceId, caller.workspaceId),
        eq(supplierBillTable.status, "approved"),
        sql`${supplierBillLineTable.priceVariance} is not null and ${supplierBillLineTable.priceVariance} <> 0`,
        query.from ? gte(supplierBillTable.billDate, query.from) : undefined,
        query.to ? lte(supplierBillTable.billDate, query.to) : undefined,
        query.supplierId
          ? eq(supplierBillTable.supplierId, query.supplierId)
          : undefined,
        query.itemId
          ? eq(supplierBillLineTable.itemId, query.itemId)
          : undefined,
        hidden.length > 0
          ? or(
              sql`${purchaseOrderTable.projectId} is null`,
              notInArray(purchaseOrderTable.projectId, [...hidden]),
            )
          : undefined,
      ),
    )
    .orderBy(desc(supplierBillTable.billDate), desc(supplierBillTable.number))
    .limit(MAX_ROWS + 1);
  let total = "0";
  let unconverted = 0;
  const lines = rows.slice(0, MAX_ROWS).map((row) => {
    const variance = row.priceVariance ?? "0";
    const inCompany = inCompanyCurrency(
      variance,
      row.currency === company,
      row.exchangeRate,
      digits,
    );
    if (inCompany === null) unconverted += 1;
    else total = addDecimal(total, inCompany);
    return { ...row, priceVariance: variance, companyVariance: inCompany };
  });
  return {
    companyCurrency: company,
    lines,
    truncated: rows.length > MAX_ROWS,
    total,
    unconverted,
  };
}
