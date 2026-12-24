import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { configurationsOf } from "../configurator/uses";
import { loadCustomer, pricesFor } from "../customer/service";
import {
  salesInvoiceTable,
  salesOrderLineTable,
  salesOrderTable,
  serviceReturnLineTable,
  serviceReturnTable,
} from "../database/schema";
import { pdfTranslator } from "../pdf/text";
import { insertInvoice } from "../sales-invoice/service";
import { createSalesOrder } from "../sales-order/service";
import type { PostingContext } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  announceReturn,
  onReturn,
  type ReturnCall,
  type ReturnLineRow,
  type ReturnRow,
  returnHistory,
  saveLine,
} from "./core";
import { plainPercent } from "./types";

// What a return's decisions make in Sales: a credit note for the lines
// decided "Credit", a replacement order (at no charge) for those decided
// "Replace". Each through Sales' own create functions, one per return at a
// time; asking again while one stands answers the one there is.

type Made = { id: string; number: string };

/** A credit note's lines give money back. */
const negative = (price: string) =>
  compareDecimal(price, "0") === 0
    ? "0"
    : price.startsWith("-")
      ? price.slice(1)
      : `-${price}`;

const quantityOf = (
  line: Pick<ReturnLineRow, "quantity" | "receivedQuantity">,
) =>
  compareDecimal(line.receivedQuantity, "0") > 0
    ? line.receivedQuantity
    : line.quantity;

function assertDecidable(row: ReturnRow) {
  if (row.status !== "received" && row.status !== "closed") {
    throw new HTTPException(409, {
      message: `The return is ${row.status}, so this isn't possible now.`,
    });
  }
}

type Credit = {
  quantity: string;
  unitPrice: string;
  /** The code and rate the order's line was sold with. */
  taxCodeId?: string | null;
  taxRate?: string | null;
};

/** How many of each item other returns of this order gave money back for. */
async function creditedBefore(
  { tx }: PostingContext,
  orderId: string,
): Promise<Map<string, string>> {
  const rows = await tx
    .select({
      itemId: serviceReturnLineTable.itemId,
      quantity: serviceReturnLineTable.quantity,
      receivedQuantity: serviceReturnLineTable.receivedQuantity,
    })
    .from(serviceReturnLineTable)
    .innerJoin(
      serviceReturnTable,
      eq(serviceReturnTable.id, serviceReturnLineTable.returnId),
    )
    .innerJoin(
      salesInvoiceTable,
      eq(salesInvoiceTable.id, serviceReturnLineTable.creditInvoiceId),
    )
    .where(
      and(
        eq(serviceReturnTable.orderId, orderId),
        ne(salesInvoiceTable.status, "voided"),
      ),
    );
  const out = new Map<string, string>();
  for (const row of rows) {
    if (!row.itemId) continue;
    out.set(
      row.itemId,
      addDecimal(out.get(row.itemId) ?? "0", quantityOf(row)),
    );
  }
  return out;
}

const less = (a: string, b: string) => addDecimal(a, `-${b}`);
const least = (a: string, b: string) => (compareDecimal(a, b) <= 0 ? a : b);

/**
 * The prices and taxes a line is credited at: its order's, else the
 * customer's. An item the order sold on several lines comes back from the
 * first one on, each no further than it shipped, so never more is given back
 * than was charged.
 */
async function creditPrices(
  context: PostingContext,
  row: ReturnRow,
  lines: readonly ReturnLineRow[],
  currency: string,
): Promise<Map<string, Credit[]>> {
  const { tx } = context;
  const out = new Map<string, Credit[]>();
  const items = lines.filter((line) => line.itemId);
  if (row.orderId && items.length > 0) {
    const ordered = await tx
      .select({
        itemId: salesOrderLineTable.itemId,
        unitPrice: salesOrderLineTable.unitPrice,
        discountPercent: salesOrderLineTable.discountPercent,
        shipped: salesOrderLineTable.shippedQuantity,
        taxCodeId: salesOrderLineTable.taxCodeId,
        taxRate: salesOrderLineTable.taxRate,
      })
      .from(salesOrderLineTable)
      .where(
        and(
          eq(salesOrderLineTable.orderId, row.orderId),
          inArray(
            salesOrderLineTable.itemId,
            items.map((line) => line.itemId as string),
          ),
        ),
      )
      .orderBy(asc(salesOrderLineTable.position));
    const left = ordered.map(({ discountPercent, unitPrice, ...entry }) => ({
      ...entry,
      unitPrice: roundDecimal(
        divideDecimal(
          multiplyDecimal(unitPrice, less("100", discountPercent)),
          "100",
        ),
      ),
    }));
    /** Takes a quantity of an item off the order's lines, in their order. */
    const take = (itemId: string | null, quantity: string): Credit[] => {
      const sold = left.filter((entry) => entry.itemId === itemId);
      const taken: Credit[] = [];
      let open = quantity;
      for (const [index, entry] of sold.entries()) {
        if (compareDecimal(open, "0") <= 0) break;
        // More than the lines account for: at the last one's price.
        const part =
          index === sold.length - 1 ? open : least(open, entry.shipped);
        if (compareDecimal(part, "0") <= 0) continue;
        entry.shipped = less(entry.shipped, part);
        open = less(open, part);
        const { unitPrice, taxCodeId, taxRate } = entry;
        const same = taken.find(
          (one) =>
            compareDecimal(one.unitPrice, unitPrice) === 0 &&
            one.taxCodeId === taxCodeId &&
            one.taxRate === taxRate,
        );
        if (same) same.quantity = addDecimal(same.quantity, part);
        else taken.push({ quantity: part, unitPrice, taxCodeId, taxRate });
      }
      return taken;
    };
    for (const [itemId, quantity] of await creditedBefore(
      context,
      row.orderId,
    )) {
      take(itemId, quantity);
    }
    for (const line of items) {
      const parts = take(line.itemId, quantityOf(line));
      if (parts.length > 0) out.set(line.id, parts);
    }
  }
  const rest = items.filter((line) => !out.has(line.id));
  if (rest.length > 0) {
    const prices = await pricesFor(tx, {
      workspaceId: row.workspaceId,
      customer: await loadCustomer(tx, row.workspaceId, row.customerId),
      currency,
      onDate: await workspaceToday(row.workspaceId, tx),
      lines: rest.map((line) => ({
        key: line.id,
        itemId: line.itemId as string,
        quantity: quantityOf(line),
      })),
    });
    for (const line of rest) {
      out.set(line.id, [
        {
          quantity: quantityOf(line),
          unitPrice: prices.get(line.id)?.unitPrice ?? "0",
        },
      ]);
    }
  }
  return out;
}

/** The money terms of the order the goods were sold on, null without one. */
async function soldOn(context: PostingContext, row: ReturnRow) {
  if (!row.orderId) return null;
  const [order] = await context.tx
    .select({
      currency: salesOrderTable.currency,
      exchangeRate: salesOrderTable.exchangeRate,
      taxPercent: salesOrderTable.taxPercent,
    })
    .from(salesOrderTable)
    .where(eq(salesOrderTable.id, row.orderId));
  return order ?? null;
}

/**
 * The restocking fee a credit note keeps back: the return's percent of what
 * its lines credit, as one line of its own. Null without a fee.
 */
export function restockFeeLine(
  percent: string,
  credited: readonly { quantity: string; unitPrice: string }[],
  label: (percent: string) => string,
) {
  if (compareDecimal(percent, "0") <= 0) return null;
  const gross = credited.reduce(
    (sum, line) =>
      addDecimal(sum, multiplyDecimal(line.quantity, line.unitPrice)),
    "0",
  );
  const fee = roundDecimal(
    divideDecimal(multiplyDecimal(gross, percent), "100"),
  );
  if (compareDecimal(fee, "0") <= 0) return null;
  return {
    itemId: null,
    description: label(plainPercent(percent)),
    quantity: "1",
    unitPrice: fee,
  };
}

/** A draft credit note for the lines decided "Credit" that have none. */
export function creditNoteForReturn(
  call: ReturnCall & { locale?: string },
): Promise<Made> {
  return onReturn(call, "credit_note", async (row, lines, context) => {
    assertDecidable(row);
    const { tx } = context;
    const open = lines.filter(
      (line) => line.disposition === "credit" && !line.creditInvoiceId,
    );
    if (open.length === 0) {
      const made = lines.find((line) => line.creditInvoiceId);
      if (made?.creditInvoiceId) {
        const [invoice] = await tx
          .select({
            id: salesInvoiceTable.id,
            number: salesInvoiceTable.number,
          })
          .from(salesInvoiceTable)
          .where(eq(salesInvoiceTable.id, made.creditInvoiceId));
        if (invoice) return invoice;
      }
      throw new HTTPException(422, {
        message: "No line of this return is decided Credit",
      });
    }
    const customer = await loadCustomer(tx, row.workspaceId, row.customerId);
    const order = await soldOn(context, row);
    const currency = order?.currency ?? customer.currency;
    const prices = await creditPrices(context, row, open, currency);
    const credited = open.flatMap((line) => {
      const none: Credit = { quantity: quantityOf(line), unitPrice: "0" };
      return (prices.get(line.id) ?? [none]).map((credit) => ({
        itemId: line.itemId,
        description: line.description,
        quantity: credit.quantity,
        unitPrice: negative(credit.unitPrice),
        taxCodeId: credit.taxCodeId ?? null,
        taxRate: credit.taxRate ?? null,
      }));
    });
    const t = pdfTranslator(call.locale ?? "en-US");
    // The fee comes off with the tax of the lines it is kept back from, so
    // lines of different tax codes each keep back their own.
    const taxed = new Map<string, typeof credited>();
    for (const line of credited) {
      const key = `${line.taxCodeId ?? ""}|${line.taxRate ?? ""}`;
      taxed.set(key, [...(taxed.get(key) ?? []), line]);
    }
    const fees = [...taxed.values()].flatMap((group) => {
      const fee = restockFeeLine(
        row.restockFeePercent,
        group.map((line) => ({
          quantity: line.quantity,
          unitPrice: negative(line.unitPrice),
        })),
        (percent) => t("service:returns.restockFeeLine", { percent }),
      );
      const { taxCodeId = null, taxRate = null } = group[0] ?? {};
      return fee ? [{ ...fee, taxCodeId, taxRate }] : [];
    });
    const invoice = await insertInvoice(context, {
      workspaceId: row.workspaceId,
      userId: call.userId,
      customer,
      contactId: row.contactId ?? undefined,
      orderId: row.orderId,
      customerPo: row.reference ?? row.number,
      currency,
      // What was charged is given back: the order's tax and kept rate.
      ...(order
        ? { taxPercent: order.taxPercent, exchangeRate: order.exchangeRate }
        : {}),
      kind: "credit_note",
      lines: [...credited, ...fees],
    });
    for (const line of open) {
      await saveLine(tx, line.id, { creditInvoiceId: invoice.id });
    }
    await returnHistory(tx, row, "credit_note_made", call.userId, {
      invoice: invoice.number,
      lines: open.length,
      ...(fees.length > 0
        ? { restockFeePercent: plainPercent(row.restockFeePercent) }
        : {}),
    });
    announceReturn(context, row);
    return invoice;
  });
}

/**
 * The options the returned order sold each item with, when it sold it
 * with one set only. With several nobody can tell which came back, so the
 * new line has none, and making it asks for them.
 */
async function orderedOptions({ tx }: PostingContext, row: ReturnRow) {
  const options = new Map<string, string | null>();
  if (!row.orderId) return options;
  const ordered = await tx
    .select({
      id: salesOrderLineTable.id,
      itemId: salesOrderLineTable.itemId,
    })
    .from(salesOrderLineTable)
    .where(eq(salesOrderLineTable.orderId, row.orderId));
  const configurations = await configurationsOf(
    tx,
    "sales_order_line",
    ordered.map((line) => line.id),
  );
  for (const { id, itemId } of ordered) {
    if (!itemId) continue;
    const found = configurations.get(id)?.id ?? null;
    const known = options.get(itemId);
    options.set(itemId, known === undefined || known === found ? found : null);
  }
  return options;
}

/** A sales order at no charge for the lines decided "Replace". */
export function replacementForReturn(call: ReturnCall): Promise<Made> {
  return onReturn(call, "replacement_order", async (row, lines, context) => {
    assertDecidable(row);
    const { tx } = context;
    const open = lines.filter(
      (line) => line.disposition === "replace" && !line.replacementOrderId,
    );
    if (open.length === 0) {
      const made = lines.find((line) => line.replacementOrderId);
      if (made?.replacementOrderId) {
        const [order] = await tx
          .select({ id: salesOrderTable.id, number: salesOrderTable.number })
          .from(salesOrderTable)
          .where(eq(salesOrderTable.id, made.replacementOrderId));
        if (order) return order;
      }
      throw new HTTPException(422, {
        message: "No line of this return is decided Replace",
      });
    }
    const options = await orderedOptions(context, row);
    const order = await createSalesOrder(context, {
      workspaceId: row.workspaceId,
      userId: call.userId,
      customerId: row.customerId,
      contactId: row.contactId,
      customerPo: row.reference ?? row.number,
      currency:
        (await soldOn(context, row))?.currency ??
        (await loadCustomer(tx, row.workspaceId, row.customerId)).currency,
      lines: open.map((line) => ({
        kind: line.itemId ? ("item" as const) : ("charge" as const),
        itemId: line.itemId,
        description: line.description,
        quantity: quantityOf(line),
        unitPrice: "0",
        configurationId: options.get(line.itemId ?? "") ?? null,
      })),
    });
    for (const line of open) {
      await saveLine(tx, line.id, { replacementOrderId: order.id });
    }
    await returnHistory(tx, row, "replacement_order_made", call.userId, {
      order: order.number,
      lines: open.length,
    });
    announceReturn(context, row);
    return order;
  });
}

/**
 * A decision is not taken back while its credit note or replacement order
 * stands; a voided note or a cancelled order lets it go.
 */
export async function standingDocument(
  { tx }: Pick<PostingContext, "tx">,
  line: ReturnLineRow,
): Promise<string | null> {
  if (line.creditInvoiceId) {
    const [invoice] = await tx
      .select({
        number: salesInvoiceTable.number,
        status: salesInvoiceTable.status,
      })
      .from(salesInvoiceTable)
      .where(eq(salesInvoiceTable.id, line.creditInvoiceId));
    if (invoice && invoice.status !== "voided") return invoice.number;
  }
  if (line.replacementOrderId) {
    const [order] = await tx
      .select({
        number: salesOrderTable.number,
        status: salesOrderTable.status,
      })
      .from(salesOrderTable)
      .where(eq(salesOrderTable.id, line.replacementOrderId));
    if (order && order.status !== "cancelled") return order.number;
  }
  return null;
}
