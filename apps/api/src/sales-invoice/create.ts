import { addDecimal, compareDecimal, roundDecimal } from "@margaya/apps";
import { HTTPException } from "hono/http-exception";
import {
  customerPartNumbers,
  loadCustomer,
  pricesFor,
} from "../customer/service";
import db from "../database";
import { type Executor, loadStockItems } from "../inventory/catalog";
import { itemNumber, lineNames } from "../purchase-order/snapshot";
import { SALES_INVOICE_RECORD_TYPE } from "../sales/types";
import {
  loadOrder,
  loadOrderLines,
  needsApprovalAgain,
  type OrderLineRow,
} from "../sales-order/core";
import { lockSalesOrder } from "../sales-order/service";
import { isOpenStatus, quantityToInvoice } from "../sales-order/status";
import {
  assertPreflight,
  type PostingContext,
  withSafePosting,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { type InvoiceCall, onInvoice, syncOrder } from "./action";
import {
  bad,
  checkedDecimal,
  type InvoiceLineInput,
  type TypedInvoiceLine,
  withCustomerPrices,
} from "./lines";
import { assertBillable, createDraftInvoice, insertInvoice } from "./service";

// The ways a person makes an invoice: from a sales order (what left so far,
// or chosen quantities), for nothing but a customer, or as a copy. What the
// lines of an order have on invoices is counted from the draft on, so two
// drafts never bill the same pieces.

export type NewInvoiceBody = {
  orderId?: string;
  /** With an order: chosen quantities. Left out: what left so far. */
  orderLines?: readonly { orderLineId: string; quantity: string }[];
  customerId?: string;
  currency?: string;
  lines?: readonly TypedInvoiceLine[];
  acknowledgedWarnings?: readonly string[];
  idempotencyKey?: string;
};

type Created = { id: string; number: string };

/**
 * What a new invoice bills of an order line unless someone says otherwise:
 * what left and isn't invoiced yet. A charge is billed at once, in full.
 */
export function suggestedQuantity(
  line: Parameters<typeof quantityToInvoice>[0],
): string {
  const left = quantityToInvoice(line);
  if (line.kind === "charge") return left;
  const shipped = addDecimal(
    line.shippedQuantity,
    `-${roundDecimal(line.invoicedQuantity)}`,
  );
  if (compareDecimal(shipped, "0") <= 0) return "0";
  return compareDecimal(shipped, left) < 0 ? shipped : left;
}

/** What can be invoiced of an order now. Quantities only. */
export async function orderLinesToInvoice(
  workspaceId: string,
  orderId: string,
) {
  const order = await loadOrder(db, workspaceId, orderId);
  const lines = await loadOrderLines(db, order.id);
  const { items, units } = await lineNames(db, lines);
  return {
    orderId: order.id,
    orderNumber: order.number,
    canInvoice:
      isOpenStatus(order.status) &&
      !(await needsApprovalAgain(db, order, lines)),
    lines: lines.map((line) => {
      const item = line.itemId ? items.get(line.itemId) : undefined;
      return {
        orderLineId: line.id,
        kind: line.kind,
        itemNumber: item ? itemNumber(item) : null,
        description: line.description,
        unitCode: line.unitId ? (units.get(line.unitId) ?? null) : null,
        quantity: roundDecimal(line.quantity),
        shippedQuantity: roundDecimal(line.shippedQuantity),
        invoicedQuantity: roundDecimal(line.invoicedQuantity),
        remainingQuantity: quantityToInvoice(line),
        suggestedQuantity: suggestedQuantity(line),
      };
    }),
  };
}

/** An order line as an invoice line; its price is the order's. */
export function billOrderLine(
  line: OrderLineRow,
  quantity: string,
): InvoiceLineInput {
  return {
    orderLineId: line.id,
    itemId: line.itemId,
    description: line.description,
    customerPartNumber: line.customerPartNumber,
    unitId: line.unitId,
    quantity,
    unitPrice: roundDecimal(line.unitPrice),
    discountPercent: line.discountPercent,
    taxCodeId: line.taxCodeId ?? null,
    taxRate: line.taxRate ?? null,
  };
}

async function invoiceOrder(
  context: PostingContext,
  input: NewInvoiceBody & {
    orderId: string;
    workspaceId: string;
    userId: string;
  },
): Promise<Created> {
  const { workspaceId, userId } = input;
  const { tx } = context;
  const order = await lockSalesOrder(context, workspaceId, input.orderId);
  if (!isOpenStatus(order.status)) {
    throw new HTTPException(409, {
      message: `The order is ${order.status.replaceAll("_", " ")}, so it can't be invoiced now.`,
    });
  }
  const orderLines = await loadOrderLines(tx, order.id);
  if (await needsApprovalAgain(tx, order, orderLines)) {
    assertPreflight([
      {
        code: "order_needs_approval",
        severity: "block",
        message: "The order changed and needs approval before it is invoiced.",
      },
    ]);
  }
  const byId = new Map(orderLines.map((line) => [line.id, line]));
  const chosen = input.orderLines
    ? input.orderLines.map(({ orderLineId, quantity }) => {
        const line = byId.get(orderLineId);
        if (!line) bad("orderLineId: the line is not on this order");
        return billOrderLine(
          line,
          checkedDecimal(quantity, "quantity", { min: "positive" }),
        );
      })
    : orderLines.flatMap((line) => {
        const quantity = suggestedQuantity(line);
        return compareDecimal(quantity, "0") > 0
          ? [billOrderLine(line, quantity)]
          : [];
      });
  if (chosen.length === 0) {
    assertPreflight([
      {
        code: "nothing_to_invoice",
        severity: "block",
        message:
          "Nothing that left is still to invoice. Choose the quantities to invoice earlier.",
      },
    ]);
  }
  await syncOrder(context, {
    order,
    userId,
    before: [],
    after: chosen,
    acknowledgedWarnings: input.acknowledgedWarnings,
  });
  return insertInvoice(context, {
    workspaceId,
    userId,
    customer: await loadCustomer(tx, workspaceId, order.customerId),
    orderId: order.id,
    ...(order.billToId ? { billToId: order.billToId } : {}),
    customerPo: order.customerPo,
    currency: order.currency,
    exchangeRate: order.exchangeRate,
    taxPercent: order.taxPercent,
    lines: chosen,
  });
}

async function invoiceCustomer(
  context: PostingContext,
  input: NewInvoiceBody & {
    customerId: string;
    workspaceId: string;
    userId: string;
  },
): Promise<Created> {
  const { workspaceId, userId, customerId } = input;
  const customer = await loadCustomer(context.tx, workspaceId, customerId);
  const currency = (input.currency ?? customer.currency).toUpperCase();
  const lines = await withCustomerPrices(context.tx, {
    workspaceId,
    customer,
    currency,
    lines: input.lines ?? [],
  });
  return createDraftInvoice(context, {
    workspaceId,
    userId,
    customerId,
    currency,
    lines: lines.map((line) => ({
      ...line,
      description: line.description ?? "",
      discountPercent: line.discountPercent ?? undefined,
    })),
  });
}

export async function createInvoice(
  input: NewInvoiceBody & { workspaceId: string; userId: string },
): Promise<Created> {
  const { workspaceId, userId, orderId, customerId } = input;
  if (!orderId === !customerId) {
    bad("Name an order or a customer, not both");
  }
  const { result } = await withSafePosting(
    {
      workspaceId,
      userId,
      scope: "sales.invoice_create",
      recordType: SALES_INVOICE_RECORD_TYPE,
      recordId: orderId ?? customerId ?? "",
      idempotencyKey: input.idempotencyKey,
      // There is no invoice to lock yet; the key makes a retry safe.
      lock: async () => true,
    },
    (_, context) =>
      orderId
        ? invoiceOrder(context, { ...input, orderId })
        : invoiceCustomer(context, { ...input, customerId: customerId ?? "" }),
  );
  return result;
}

/**
 * A new draft with the same lines, dated today: for the next month, or to
 * make a voided invoice again. It bills its order or job again, so it is
 * refused while the first one stands.
 */
export async function copyInvoice(
  call: InvoiceCall & { acknowledgedWarnings?: readonly string[] },
): Promise<Created> {
  const { result } = await onInvoice(
    call,
    null,
    "invoice_copy",
    async ({ invoice, lines, order }, context) => {
      const { workspaceId, userId } = call;
      const customer = await loadCustomer(
        context.tx,
        workspaceId,
        invoice.customerId,
      );
      const copied = lines.map((line) => ({
        orderLineId: line.orderLineId,
        itemId: line.itemId,
        description: line.description,
        customerPartNumber: line.customerPartNumber,
        unitId: line.unitId,
        quantity: roundDecimal(line.quantity),
        unitPrice: roundDecimal(line.unitPrice),
        discountPercent: line.discountPercent,
        taxCodeId: line.taxCodeId ?? null,
        taxRate: line.taxRate ?? null,
      }));
      await syncOrder(context, {
        order,
        userId,
        before: [],
        after: copied,
        acknowledgedWarnings: call.acknowledgedWarnings,
      });
      if (!order) {
        // Its job, if it has one, is checked here too.
        await assertBillable(context.tx, {
          workspaceId,
          customer,
          serviceJobId: invoice.serviceJobId,
        });
      }
      return insertInvoice(context, {
        workspaceId,
        userId,
        customer,
        contactId: invoice.contactId,
        billToId: invoice.billToId,
        orderId: invoice.orderId,
        serviceJobId: invoice.serviceJobId,
        customerPo: invoice.customerPo,
        currency: invoice.currency,
        taxPercent: invoice.taxPercent,
        terms: invoice.terms,
        customerNotes: invoice.customerNotes,
        lines: copied,
      });
    },
  );
  return result;
}

/** What a new line starts with for an item: its name, unit and price. */
export async function lineDefaults(
  executor: Executor,
  input: {
    workspaceId: string;
    customerId: string;
    currency: string;
    itemId: string;
    quantity: string;
    prices: boolean;
  },
) {
  const { workspaceId, itemId } = input;
  const quantity = checkedDecimal(input.quantity, "quantity", {
    min: "positive",
  });
  const customer = await loadCustomer(executor, workspaceId, input.customerId);
  const item = (await loadStockItems(executor, workspaceId, [itemId])).get(
    itemId,
  );
  if (!item) bad("itemId: item not found");
  const [prices, partNumbers] = await Promise.all([
    pricesFor(executor, {
      workspaceId,
      customer,
      currency: input.currency,
      onDate: await workspaceToday(workspaceId),
      lines: [{ key: itemId, itemId, quantity }],
    }),
    customerPartNumbers(executor, customer.id, [itemId]),
  ]);
  return {
    description: item.name,
    customerPartNumber: partNumbers.get(itemId)?.partNumber ?? null,
    unitId: item.unitId,
    unitCode: item.unitCode,
    unitPrice: input.prices ? (prices.get(itemId)?.unitPrice ?? null) : null,
  };
}
