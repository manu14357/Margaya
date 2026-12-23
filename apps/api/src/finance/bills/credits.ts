import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type db from "../../database";
import {
  itemTable,
  purchaseOrderLineTable,
  type SupplierBillLineProblem,
  type SupplierBillStatus,
  type SupplierCreditReason,
  supplierBillLineTable,
  supplierBillTable,
  supplierReturnLineTable,
  supplierReturnTable,
} from "../../database/schema";
import { pdfTranslator } from "../../pdf/text";
import type { AppLocale } from "../../project-template/text";
import type { Transaction } from "../../utils/posting";
import { negate } from "./math";

// What is special about a credit from a supplier (a supplier bill of kind
// credit). Its lines are positive and say what they are for:
//   returned      goods sent back; checked against the shipped returns
//   not_received  billed, but the goods never came; no longer counts as billed
//   price         a lower price or a discount
//   fee           what the supplier keeps; the only line that takes away
// A credit moves no stock: a return's shipment did that already. It lowers
// what is owed, what counts as billed (not_received only) and the purchase
// price variance (returned and price).

type Executor = typeof db | Transaction;
type BillRow = typeof supplierBillTable.$inferSelect;
type BillLineRow = typeof supplierBillLineTable.$inferSelect;

const OPEN_STATUSES: SupplierBillStatus[] = ["draft", "matched", "approved"];

export type CreditLine = {
  orderLineId?: string | null;
  description?: string | null;
  quantity: string;
  unitPrice?: string | null;
  creditReason: SupplierCreditReason;
  taxCodeId?: string | null;
  keptTax?: Pick<BillLineRow, "taxCodeId" | "taxRate">;
};

const positive = (value: string) => compareDecimal(value, "0") > 0;
const less = (a: string, b: string) => addDecimal(a, negate(b));
const min = (a: string, b: string) => (compareDecimal(a, b) < 0 ? a : b);
const atLeastZero = (value: string) => (positive(value) ? value : "0");

/** A line's amount as it counts in the credit's total: a fee takes away. */
export function signedAmount(line: {
  amount: string;
  creditReason: SupplierCreditReason | null;
}): string {
  return line.creditReason === "fee" ? negate(line.amount) : line.amount;
}

/** Shipped back per order line, in its purchase unit. */
export async function returnedQuantities(
  executor: Executor,
  orderLineIds: readonly string[],
): Promise<Map<string, string>> {
  if (orderLineIds.length === 0) return new Map();
  const rows = await executor
    .select({
      orderLineId: purchaseOrderLineTable.id,
      quantity: sql<string>`trim_scale(sum(${supplierReturnLineTable.quantity}))::text`,
      factor: purchaseOrderLineTable.conversionFactor,
    })
    .from(supplierReturnLineTable)
    .innerJoin(
      supplierReturnTable,
      eq(supplierReturnTable.id, supplierReturnLineTable.returnId),
    )
    .innerJoin(
      purchaseOrderLineTable,
      eq(
        purchaseOrderLineTable.id,
        supplierReturnLineTable.purchaseOrderLineId,
      ),
    )
    .where(
      and(
        inArray(purchaseOrderLineTable.id, [...orderLineIds]),
        eq(supplierReturnTable.status, "shipped"),
      ),
    )
    .groupBy(purchaseOrderLineTable.id);
  return new Map(
    rows.map((row) => [
      row.orderLineId,
      divideDecimal(row.quantity, row.factor),
    ]),
  );
}

/** Credited per order line for one reason, by credits of these statuses. */
async function creditedQuantities(
  executor: Executor,
  orderLineIds: readonly string[],
  reason: SupplierCreditReason,
  input: { exceptId?: string; statuses: readonly SupplierBillStatus[] },
): Promise<Map<string, string>> {
  if (orderLineIds.length === 0) return new Map();
  const rows = await executor
    .select({
      orderLineId: supplierBillLineTable.orderLineId,
      quantity: sql<string>`trim_scale(sum(${supplierBillLineTable.quantity}))::text`,
    })
    .from(supplierBillLineTable)
    .innerJoin(
      supplierBillTable,
      eq(supplierBillTable.id, supplierBillLineTable.billId),
    )
    .where(
      and(
        inArray(supplierBillLineTable.orderLineId, [...orderLineIds]),
        eq(supplierBillTable.kind, "credit"),
        eq(supplierBillLineTable.creditReason, reason),
        inArray(supplierBillTable.status, [...input.statuses]),
        input.exceptId ? ne(supplierBillTable.id, input.exceptId) : undefined,
      ),
    )
    .groupBy(supplierBillLineTable.orderLineId);
  return new Map(
    rows.flatMap((row) =>
      row.orderLineId ? [[row.orderLineId, row.quantity] as const] : [],
    ),
  );
}

/** Sent back and not credited yet, per order line. */
async function returnedToCredit(
  executor: Executor,
  orderLineIds: readonly string[],
) {
  const [returned, credited] = await Promise.all([
    returnedQuantities(executor, orderLineIds),
    creditedQuantities(executor, orderLineIds, "returned", {
      statuses: OPEN_STATUSES,
    }),
  ]);
  return new Map(
    [...returned].map(([id, quantity]) => [
      id,
      atLeastZero(less(quantity, credited.get(id) ?? "0")),
    ]),
  );
}

/**
 * What a bill still has to be credited for, line by line: goods sent back,
 * goods billed that never came, and what was billed above the receipt price.
 * `billed` is what open bills hold of each order line, less earlier credits.
 */
export async function creditLinesOfBill(
  executor: Executor,
  billId: string,
  input: { billed: Map<string, string>; received: Map<string, string> },
): Promise<CreditLine[]> {
  const lines = (
    await executor
      .select()
      .from(supplierBillLineTable)
      .where(eq(supplierBillLineTable.billId, billId))
      .orderBy(supplierBillLineTable.position, supplierBillLineTable.id)
  ).filter((line) => line.orderLineId);
  const ids = lines.map((line) => line.orderLineId as string);
  const sentBack = await returnedToCredit(executor, ids);
  const lowered = await creditedQuantities(executor, ids, "price", {
    statuses: OPEN_STATUSES,
  });
  const ahead = new Map(
    ids.map((id) => [
      id,
      atLeastZero(
        less(input.billed.get(id) ?? "0", input.received.get(id) ?? "0"),
      ),
    ]),
  );
  const out: CreditLine[] = [];
  for (const line of lines) {
    const orderLineId = line.orderLineId as string;
    let left = line.quantity;
    const take = (
      pool: Map<string, string>,
      creditReason: SupplierCreditReason,
    ) => {
      const quantity = min(left, pool.get(orderLineId) ?? "0");
      if (!positive(quantity)) return;
      pool.set(orderLineId, less(pool.get(orderLineId) ?? "0", quantity));
      left = less(left, quantity);
      out.push({
        orderLineId,
        description: line.description,
        quantity,
        unitPrice: line.unitPrice,
        creditReason,
        keptTax: line,
      });
    };
    take(sentBack, "returned");
    take(ahead, "not_received");
    const over = line.receiptPrice
      ? less(line.unitPrice, line.receiptPrice)
      : "0";
    if (positive(over) && positive(left) && !lowered.has(orderLineId)) {
      out.push({
        orderLineId,
        description: line.description,
        quantity: left,
        unitPrice: over,
        creditReason: "price",
        keptTax: line,
      });
    }
  }
  return out;
}

type ReturnRow = typeof supplierReturnTable.$inferSelect;

export async function loadReturnToCredit(
  executor: Transaction,
  workspaceId: string,
  returnId: string,
): Promise<ReturnRow> {
  const [row] = await executor
    .select()
    .from(supplierReturnTable)
    .where(
      and(
        eq(supplierReturnTable.id, returnId),
        eq(supplierReturnTable.workspaceId, workspaceId),
      ),
    )
    // Voiding its shipment waits for this credit, and then refuses.
    .for("update");
  if (!row) throw new HTTPException(404, { message: "Return not found" });
  if (row.status !== "shipped") {
    throw new HTTPException(409, {
      message: "Only a return that was shipped can be credited.",
    });
  }
  return row;
}

/**
 * The lines of a return as the supplier should credit them, at the price
 * they were billed (the bill credited first, then the newest approved one,
 * then the order's price), and its restocking fee. Also the approved bills
 * those lines are on.
 */
export async function creditLinesOfReturn(
  executor: Executor,
  row: ReturnRow,
  input: { creditedBillId: string | null; locale: AppLocale },
): Promise<{ lines: CreditLine[]; billIds: string[] }> {
  const lines = await executor
    .select({
      orderLineId: supplierReturnLineTable.purchaseOrderLineId,
      quantity: supplierReturnLineTable.quantity,
      factor: purchaseOrderLineTable.conversionFactor,
      orderPrice: purchaseOrderLineTable.unitPrice,
      description: purchaseOrderLineTable.description,
      taxCodeId: purchaseOrderLineTable.taxCodeId,
      taxRate: purchaseOrderLineTable.taxRate,
      itemNumber: itemTable.number,
      itemName: itemTable.name,
    })
    .from(supplierReturnLineTable)
    .leftJoin(
      purchaseOrderLineTable,
      eq(
        purchaseOrderLineTable.id,
        supplierReturnLineTable.purchaseOrderLineId,
      ),
    )
    .leftJoin(itemTable, eq(itemTable.id, supplierReturnLineTable.itemId))
    .where(eq(supplierReturnLineTable.returnId, row.id))
    .orderBy(supplierReturnLineTable.position);
  const ids = [...new Set(lines.flatMap((line) => line.orderLineId ?? []))];
  const left = await returnedToCredit(executor, ids);
  const billed =
    ids.length === 0
      ? []
      : await executor
          .select({
            billId: supplierBillLineTable.billId,
            orderLineId: supplierBillLineTable.orderLineId,
            unitPrice: supplierBillLineTable.unitPrice,
            taxCodeId: supplierBillLineTable.taxCodeId,
            taxRate: supplierBillLineTable.taxRate,
          })
          .from(supplierBillLineTable)
          .innerJoin(
            supplierBillTable,
            eq(supplierBillTable.id, supplierBillLineTable.billId),
          )
          .where(
            and(
              inArray(supplierBillLineTable.orderLineId, ids),
              eq(supplierBillTable.kind, "bill"),
              eq(supplierBillTable.status, "approved"),
            ),
          )
          .orderBy(desc(supplierBillTable.approvedAt));
  const out: CreditLine[] = [];
  for (const line of lines) {
    if (!line.orderLineId || !line.factor) {
      out.push({
        description: [line.itemNumber, line.itemName]
          .filter(Boolean)
          .join(" · "),
        quantity: line.quantity,
        unitPrice: "0",
        creditReason: "returned",
      });
      continue;
    }
    const quantity = min(
      divideDecimal(line.quantity, line.factor),
      left.get(line.orderLineId) ?? "0",
    );
    if (!positive(quantity)) continue;
    left.set(
      line.orderLineId,
      less(left.get(line.orderLineId) ?? "0", quantity),
    );
    const mine = billed.filter((one) => one.orderLineId === line.orderLineId);
    const bill =
      mine.find((one) => one.billId === input.creditedBillId) ?? mine[0];
    out.push({
      orderLineId: line.orderLineId,
      description: line.description,
      quantity,
      unitPrice: bill?.unitPrice ?? line.orderPrice,
      creditReason: "returned",
      keptTax: bill ?? line,
    });
  }
  if (out.length > 0 && row.restockingFee && positive(row.restockingFee)) {
    out.push({
      description: pdfTranslator(input.locale)(
        "purchasing:bills.credit.feeLine",
        { number: row.number },
      ),
      quantity: "1",
      unitPrice: row.restockingFee,
      creditReason: "fee",
      taxCodeId: null,
    });
  }
  return { lines: out, billIds: [...new Set(billed.map((one) => one.billId))] };
}

export type CreditLineMatch = {
  problems: SupplierBillLineProblem[];
  priceVariance: string | null;
  receiptPrice: string | null;
};

/**
 * The match of a credit: goods sent back against the shipped returns, goods
 * that never came against what is billed beyond the receipts, and the
 * credits of a bill against its total. The caller holds the orders' locks.
 */
export async function matchCredit(
  tx: Transaction,
  credit: BillRow,
  lines: readonly BillLineRow[],
  input: {
    /** Net billed by the others, and received, per order line. */
    billed: Map<string, string>;
    received: Map<string, string>;
    receiptPrice: (orderLineId: string) => string | null;
    round: (value: string) => string;
  },
): Promise<Map<string, CreditLineMatch>> {
  const ids = [...new Set(lines.flatMap((line) => line.orderLineId ?? []))];
  const returned = await returnedQuantities(tx, ids);
  const creditedBefore = await creditedQuantities(tx, ids, "returned", {
    exceptId: credit.id,
    statuses: ["matched", "approved"],
  });
  const sentBack = new Map(
    ids.map((id) => [
      id,
      atLeastZero(less(returned.get(id) ?? "0", creditedBefore.get(id) ?? "0")),
    ]),
  );
  const ahead = new Map(
    ids.map((id) => [
      id,
      atLeastZero(
        less(input.billed.get(id) ?? "0", input.received.get(id) ?? "0"),
      ),
    ]),
  );
  const result = new Map<string, CreditLineMatch>();
  for (const line of lines) {
    const match: CreditLineMatch = {
      problems: [],
      priceVariance: null,
      receiptPrice: null,
    };
    result.set(line.id, match);
    const id = line.orderLineId;
    if (!id) continue;
    const check = (pool: Map<string, string>, code: string) => {
      const free = pool.get(id) ?? "0";
      if (compareDecimal(line.quantity, free) > 0) {
        match.problems.push({
          code,
          values: { credited: roundDecimal(line.quantity), left: free },
        });
      }
      pool.set(id, atLeastZero(less(free, line.quantity)));
    };
    // What goods were worth: a lower price is not about goods.
    if (line.creditReason !== "price") {
      match.receiptPrice = input.receiptPrice(id);
    }
    if (line.creditReason === "returned") {
      check(sentBack, "credit_over_returned");
      if (match.receiptPrice !== null) {
        match.priceVariance = negate(
          input.round(
            multiplyDecimal(
              line.quantity,
              less(line.unitPrice, match.receiptPrice),
            ),
          ),
        );
      }
    } else if (line.creditReason === "not_received") {
      check(ahead, "credit_over_billed");
    } else if (line.creditReason === "price") {
      match.priceVariance = negate(line.amount);
    }
  }
  const [bill] = credit.creditedBillId
    ? await tx
        .select({ total: supplierBillTable.total })
        .from(supplierBillTable)
        .where(eq(supplierBillTable.id, credit.creditedBillId))
        .for("update")
    : [];
  if (bill) {
    const [others] = await tx
      .select({
        total: sql<string>`coalesce(sum(${supplierBillTable.total}), 0)::text`,
      })
      .from(supplierBillTable)
      .where(
        and(
          eq(supplierBillTable.creditedBillId, credit.creditedBillId as string),
          inArray(supplierBillTable.status, ["matched", "approved"]),
          ne(supplierBillTable.id, credit.id),
        ),
      );
    const free = less(bill.total, others?.total ?? "0");
    const first = lines[0] ? result.get(lines[0].id) : undefined;
    if (first && compareDecimal(credit.total, free) > 0) {
      first.problems.push({
        code: "credit_over_bill",
        values: {
          credited: roundDecimal(credit.total),
          left: atLeastZero(free),
        },
      });
    }
  }
  if (credit.supplierReturnId) {
    // Two credits of one return are matched one after the other.
    await tx
      .select({ id: supplierReturnTable.id })
      .from(supplierReturnTable)
      .where(eq(supplierReturnTable.id, credit.supplierReturnId))
      .for("update");
    const [earlier] = await tx
      .select({ number: supplierBillTable.number })
      .from(supplierBillTable)
      .where(
        and(
          eq(supplierBillTable.supplierReturnId, credit.supplierReturnId),
          inArray(supplierBillTable.status, ["matched", "approved"]),
          ne(supplierBillTable.id, credit.id),
        ),
      )
      .limit(1);
    // Goods returned without an order line have no quantity to check, so a
    // second credit for them needs someone to say why.
    for (const line of earlier ? lines : []) {
      if (line.creditReason !== "returned" || line.orderLineId) continue;
      result.get(line.id)?.problems.push({
        code: "credit_return_again",
        values: { number: earlier?.number ?? "" },
      });
    }
  }
  return result;
}
