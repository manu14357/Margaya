import { compareDecimal, roundDecimal } from "@margaya/apps";
import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  configurationOf,
  configurationsOf,
  unlinkConfiguration,
} from "../configurator/uses";
import {
  assertCustomerParts,
  type CustomerRow,
  customerProblems,
  loadCustomer,
} from "../customer/service";
import db from "../database";
import {
  type Incoterm,
  salesOrderLineTable,
  workspaceUserTable,
} from "../database/schema";
import { documentExchangeRate } from "../finance/sales-tax";
import { type Executor, loadStockItems } from "../inventory/catalog";
import { assertPreflight, type PostingContext } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  acknowledgeInHistory,
  assertAllowed,
  type OrderCall,
  onOrder,
} from "./action";
import { approvalProblems, askForApproval, claimForApproval } from "./approval";
import { confirmProblems, copiedAddresses } from "./confirm";
import {
  announceOrder,
  loadOrder,
  loadOrderLines,
  neededApproval,
  type OrderLineRow,
  type OrderRow,
  orderHistory,
  saveOrder,
} from "./core";
import {
  bad,
  checkedPercent,
  MANUAL_PRICE,
  type OrderLineInput,
  prepareLines,
} from "./lines";
import { assertOrderSite, customerDefaults } from "./service";
import { isOpenStatus, orderTotals } from "./status";
import { LINE_NOT_FOUND, MAX_LINES } from "./types";

// Writing an order's header and lines. Three sets of fields:
//
// - the owner, the customer's order number and our own notes: any time;
// - where it goes, promised dates and notes for the customer: until it is
//   closed;
// - the customer, the currency, tax, terms and what a line sells: a draft
//   only. Once confirmed, more is added as new lines.

export type OrderPatch = {
  customerId?: string;
  contactId?: string | null;
  shipToId?: string | null;
  billToId?: string | null;
  customerPo?: string | null;
  ownerId?: string | null;
  currency?: string;
  taxPercent?: string;
  orderDate?: string | null;
  promisedDate?: string | null;
  siteId?: string | null;
  terms?: string | null;
  shippingMethod?: string | null;
  incoterm?: Incoterm | null;
  carrier?: string | null;
  customerNotes?: string | null;
  internalNotes?: string | null;
};

const DRAFT_FIELDS = [
  "customerId",
  "currency",
  "taxPercent",
  "orderDate",
  "terms",
] as const satisfies readonly (keyof OrderPatch)[];
const OPEN_FIELDS = [
  "contactId",
  "shipToId",
  "billToId",
  "promisedDate",
  "siteId",
  "shippingMethod",
  "incoterm",
  "carrier",
  "customerNotes",
] as const satisfies readonly (keyof OrderPatch)[];

const text = (value: string | null | undefined) =>
  value === undefined ? undefined : value?.trim() || null;

/** The person in charge is a member, or 400. */
export async function assertOrderOwner(
  executor: Executor,
  workspaceId: string,
  userId: string,
) {
  const [member] = await executor
    .select({ id: workspaceUserTable.userId })
    .from(workspaceUserTable)
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        eq(workspaceUserTable.userId, userId),
      ),
    )
    .limit(1);
  if (!member) bad("ownerId: not a member of this workspace");
}

/** A price nobody typed and no quote fixed: it follows the price list. */
export const followsPriceList = (
  line: Pick<OrderLineRow, "itemId" | "priceSource" | "quoteLineId">,
) =>
  line.itemId !== null &&
  line.quoteLineId === null &&
  line.priceSource !== MANUAL_PRICE;

const asInput = (line: OrderLineRow): OrderLineInput => ({
  kind: line.kind,
  itemId: line.itemId,
  description: line.description,
  customerPartNumber: line.customerPartNumber,
  unitId: line.unitId,
  quantity: roundDecimal(line.quantity),
  unitPrice: roundDecimal(line.unitPrice),
  discountPercent: roundDecimal(line.discountPercent, 3),
  priceSource: line.priceSource,
  promisedDate: line.promisedDate,
  fulfilment: line.fulfilment,
  quoteLineId: line.quoteLineId,
  note: line.note,
});

async function pricingOf(
  executor: Executor,
  order: Pick<OrderRow, "workspaceId" | "currency">,
  customer: CustomerRow,
) {
  return {
    workspaceId: order.workspaceId,
    customer,
    currency: order.currency,
    onDate: await workspaceToday(order.workspaceId, executor),
  };
}

/** Another customer or currency: lines priced from a list are priced again. */
async function priceAgain(
  context: PostingContext,
  order: OrderRow,
  customer: CustomerRow,
  lines: readonly OrderLineRow[],
) {
  const { tx } = context;
  const listed = lines.filter(followsPriceList);
  const configurations = await configurationsOf(
    tx,
    "sales_order_line",
    listed.map((line) => line.id),
  );
  const prepared = await prepareLines(
    tx,
    await pricingOf(tx, order, customer),
    listed.map((line) => ({
      ...asInput(line),
      configurationId: configurations.get(line.id)?.id,
      unitPrice: null,
      priceSource: null,
    })),
  );
  for (const [index, line] of listed.entries()) {
    const next = prepared[index];
    if (!next) continue;
    await tx
      .update(salesOrderLineTable)
      .set({
        unitPrice: next.unitPrice,
        priceSource: next.priceSource,
        pricingRuleId: next.pricingRuleId ?? null,
        priceTrace: next.priceTrace ?? null,
      })
      .where(eq(salesOrderLineTable.id, line.id));
  }
}

export async function updateOrder(
  call: OrderCall & { patch: OrderPatch },
): Promise<void> {
  const { patch, userId } = call;
  await onOrder(call, "order_update", async (order, lines, context) => {
    const { tx } = context;
    const { workspaceId } = order;
    if (order.status !== "draft") {
      if (DRAFT_FIELDS.some((field) => patch[field] !== undefined)) {
        await assertAllowed(tx, "edit", order, lines);
      }
      if (OPEN_FIELDS.some((field) => patch[field] !== undefined)) {
        await assertAllowed(tx, "set_dates", order, lines);
      }
    }
    const customerId = patch.customerId ?? order.customerId;
    const moved = customerId !== order.customerId;
    if (moved && order.quoteId) {
      bad("customerId: an order made from a quote keeps its customer");
    }
    const customer = await loadCustomer(tx, workspaceId, customerId);
    if (moved) {
      assertPreflight(
        customerProblems(customer, "draft").filter(
          (problem) => problem.severity === "block",
        ),
      );
    }
    await assertCustomerParts(tx, customer, patch);
    if (patch.siteId && patch.siteId !== order.siteId) {
      await assertOrderSite(tx, workspaceId, patch.siteId);
    }
    if (patch.ownerId && patch.ownerId !== order.ownerId) {
      await assertOrderOwner(tx, workspaceId, patch.ownerId);
    }
    const wanted: Partial<OrderRow> = {
      // A new customer starts with its own contact, addresses and tax.
      ...(moved
        ? {
            ...(await customerDefaults(tx, customer.id)),
            customerId,
            currency: customer.currency,
            taxPercent: customer.taxPercent,
            // Shipping terms follow the new customer unless given.
            shippingMethod: customer.shippingMethod,
            incoterm: customer.incoterm,
            carrier: customer.carrier,
          }
        : {}),
      ...Object.fromEntries(
        (
          [
            "contactId",
            "shipToId",
            "billToId",
            "ownerId",
            "orderDate",
            "promisedDate",
            "siteId",
            "incoterm",
          ] as const
        ).flatMap((field) =>
          patch[field] === undefined ? [] : [[field, patch[field]]],
        ),
      ),
      ...Object.fromEntries(
        (
          [
            "customerPo",
            "terms",
            "shippingMethod",
            "carrier",
            "customerNotes",
            "internalNotes",
          ] as const
        )
          .filter((field) => patch[field] !== undefined)
          .map((field) => [field, text(patch[field])]),
      ),
      ...(patch.currency ? { currency: patch.currency.toUpperCase() } : {}),
      ...(patch.taxPercent === undefined
        ? {}
        : { taxPercent: checkedPercent(patch.taxPercent, "taxPercent") }),
    };
    const changed = (Object.keys(wanted) as (keyof OrderRow)[]).filter(
      (field) =>
        field === "taxPercent"
          ? compareDecimal(String(wanted[field]), order.taxPercent) !== 0
          : wanted[field] !== order[field],
    );
    if (changed.length === 0) return;
    const next = { ...order, ...wanted };
    const addresses =
      // A confirmed order carries a copy of its addresses.
      order.confirmedAt &&
      (next.shipToId !== order.shipToId || next.billToId !== order.billToId)
        ? await copiedAddresses(tx, next)
        : null;
    const { order: saved } = await saveOrder(tx, order, {
      ...Object.fromEntries(changed.map((field) => [field, wanted[field]])),
      ...(addresses && next.shipToId !== order.shipToId
        ? { shipTo: addresses.shipTo }
        : {}),
      ...(addresses && next.billToId !== order.billToId
        ? { billTo: addresses.billTo }
        : {}),
      // A new currency keeps today's rate to the company currency.
      ...(changed.includes("currency")
        ? {
            exchangeRate: await documentExchangeRate(
              tx,
              workspaceId,
              next.currency,
              await workspaceToday(workspaceId, tx),
            ),
          }
        : {}),
      updatedBy: userId,
    });
    if (moved || changed.includes("currency")) {
      await priceAgain(context, saved, customer, lines);
    }
    // Which fields changed, never an amount.
    await orderHistory(tx, order, "updated", userId, { fields: changed });
    announceOrder(context, order);
  });
}

function lineOf(lines: readonly OrderLineRow[], lineId: string): OrderLineRow {
  const line = lines.find((entry) => entry.id === lineId);
  if (!line) throw new HTTPException(404, { message: LINE_NOT_FOUND });
  return line;
}

/**
 * After a confirmed order became dearer: asks for approval again when its
 * new total needs it, else remembers the total as fine. Returns whether the
 * caller must open the request once this is committed.
 */
export async function settleTotal(
  context: PostingContext,
  before: OrderRow,
  userId: string,
): Promise<boolean> {
  const { tx } = context;
  if (!isOpenStatus(before.status)) return false;
  const lines = await loadOrderLines(tx, before.id);
  const needed = await neededApproval(tx, before, lines);
  if (needed) {
    assertPreflight(await approvalProblems(before.workspaceId, tx));
    await claimForApproval(context, {
      order: before,
      userId,
      policyName: needed.policy.policyName,
    });
    return true;
  }
  const { total } = orderTotals(before, lines);
  const raised =
    before.approvedTotal === null ||
    compareDecimal(total, before.approvedTotal, 4) > 0;
  await saveOrder(tx, before, {
    updatedBy: userId,
    ...(raised ? { approvedTotal: total } : {}),
  });
  return false;
}

export async function addLines(
  call: OrderCall & {
    lines: readonly OrderLineInput[];
    acknowledgedWarnings?: readonly string[];
  },
): Promise<{ inApproval: boolean }> {
  const { userId } = call;
  const { result } = await onOrder(
    call,
    "order_add_lines",
    async (order, lines, context) => {
      const { tx } = context;
      await assertAllowed(tx, "add_lines", order, lines);
      if (lines.length + call.lines.length > MAX_LINES) {
        bad(`An order has at most ${MAX_LINES} lines`);
      }
      const customer = await loadCustomer(
        tx,
        order.workspaceId,
        order.customerId,
      );
      const prepared = await prepareLines(
        tx,
        await pricingOf(tx, order, customer),
        call.lines,
      );
      const start = Math.max(-1, ...lines.map((line) => line.position)) + 1;
      const added = await tx
        .insert(salesOrderLineTable)
        .values(
          prepared.map((line, index) => ({
            ...line,
            workspaceId: order.workspaceId,
            orderId: order.id,
            position: start + index,
          })),
        )
        .returning();
      // The same check as confirming, for what is new. Throwing takes the
      // lines back.
      if (order.status !== "draft") {
        const { acknowledged } = assertPreflight(
          await confirmProblems(tx, order, added),
          call.acknowledgedWarnings,
        );
        await acknowledgeInHistory(tx, order, userId, acknowledged);
      }
      await orderHistory(tx, order, "lines_added", userId, {
        lines: added.map((line) => line.description),
      });
      announceOrder(context, order);
      if (order.status === "draft") {
        await saveOrder(tx, order, { updatedBy: userId });
        return { inApproval: false };
      }
      return { inApproval: await settleTotal(context, order, userId) };
    },
  );
  if (result.inApproval) await askForApproval(call);
  return result;
}

const OPEN_LINE_FIELDS: readonly (keyof OrderLineInput)[] = [
  "promisedDate",
  "note",
];

/** The line with the patch on top, checked and priced like a new one. */
async function patchedLine(
  executor: Executor,
  order: OrderRow,
  line: OrderLineRow,
  patch: OrderLineInput,
) {
  const customer = await loadCustomer(
    executor,
    order.workspaceId,
    order.customerId,
  );
  const swapped =
    (patch.itemId !== undefined && patch.itemId !== line.itemId) ||
    (patch.kind !== undefined && patch.kind !== line.kind);
  const typed = patch.unitPrice != null;
  // A price somebody typed stays; one from the list follows the quantity.
  const fromList =
    swapped ||
    patch.unitPrice === null ||
    (patch.quantity !== undefined && followsPriceList(line));
  const [next] = await prepareLines(
    executor,
    await pricingOf(executor, order, customer),
    [
      {
        // Another item has its own name, unit and part number.
        ...(swapped
          ? {
              kind: line.kind,
              quantity: roundDecimal(line.quantity),
              discountPercent: roundDecimal(line.discountPercent, 3),
              promisedDate: line.promisedDate,
              fulfilment: line.fulfilment,
              note: line.note,
            }
          : {
              ...asInput(line),
              configurationId: (
                await configurationOf(executor, "sales_order_line", line.id)
              )?.id,
            }),
        ...(fromList ? { unitPrice: null, priceSource: null } : {}),
        ...Object.fromEntries(
          Object.entries(patch).filter(([, value]) => value !== undefined),
        ),
        ...(typed ? { priceSource: MANUAL_PRICE } : {}),
      },
    ],
  );
  if (!next) throw new Error("The line was not prepared");
  return next;
}

export async function updateLine(
  call: OrderCall & { lineId: string; patch: OrderLineInput },
): Promise<void> {
  const { patch, userId } = call;
  await onOrder(call, "order_update_line", async (order, lines, context) => {
    const { tx } = context;
    const line = lineOf(lines, call.lineId);
    const fields = (Object.keys(patch) as (keyof OrderLineInput)[]).filter(
      (key) => patch[key] !== undefined,
    );
    if (fields.length === 0) return;
    const small = fields.every((field) => OPEN_LINE_FIELDS.includes(field));
    if (order.status !== "draft") {
      await assertAllowed(tx, small ? "set_dates" : "edit", order, lines);
    }
    const next = small
      ? {
          ...(patch.promisedDate === undefined
            ? {}
            : { promisedDate: patch.promisedDate }),
          ...(patch.note === undefined ? {} : { note: text(patch.note) }),
        }
      : await patchedLine(tx, order, line, patch);
    await tx
      .update(salesOrderLineTable)
      .set({ ...next, updatedAt: new Date() })
      .where(eq(salesOrderLineTable.id, line.id));
    // Another item has other options.
    if ("itemId" in next && next.itemId !== line.itemId) {
      await unlinkConfiguration(tx, "sales_order_line", line.id);
    }
    await saveOrder(tx, order, { updatedBy: userId });
    await orderHistory(tx, order, "line_updated", userId, {
      line: line.description,
      fields,
    });
    announceOrder(context, order);
  });
}

export async function removeLine(
  call: OrderCall & { lineId: string },
): Promise<void> {
  await onOrder(call, "order_remove_line", async (order, lines, context) => {
    const { tx } = context;
    await assertAllowed(tx, "edit", order, lines);
    const line = lineOf(lines, call.lineId);
    await tx
      .delete(salesOrderLineTable)
      .where(eq(salesOrderLineTable.id, line.id));
    await saveOrder(tx, order, { updatedBy: call.userId });
    await orderHistory(tx, order, "line_removed", call.userId, {
      line: line.description,
    });
    announceOrder(context, order);
  });
}

/** Puts the lines in the order given; every line must be named once. */
export async function reorderLines(
  call: OrderCall & { lineIds: readonly string[] },
): Promise<void> {
  await onOrder(call, "order_sort_lines", async (order, lines, context) => {
    const { tx } = context;
    await assertAllowed(tx, "edit", order, lines);
    const wanted = new Set(call.lineIds);
    if (
      wanted.size !== call.lineIds.length ||
      wanted.size !== lines.length ||
      lines.some((line) => !wanted.has(line.id))
    ) {
      throw new HTTPException(409, {
        message: "The lines changed meanwhile. Load the order again",
      });
    }
    for (const [position, lineId] of call.lineIds.entries()) {
      await tx
        .update(salesOrderLineTable)
        .set({ position })
        .where(eq(salesOrderLineTable.id, lineId));
    }
    await saveOrder(tx, order, { updatedBy: call.userId });
    announceOrder(context, order);
  });
}

/** What the form of a new item line starts with, before it is saved. */
export async function lineDefaults(
  reader: { workspaceId: string; orderId: string; prices: boolean },
  input: { itemId: string; quantity?: string },
) {
  const order = await loadOrder(db, reader.workspaceId, reader.orderId);
  const customer = await loadCustomer(db, reader.workspaceId, order.customerId);
  const [line] = await prepareLines(db, await pricingOf(db, order, customer), [
    { itemId: input.itemId, quantity: input.quantity ?? "1" },
  ]);
  if (!line) throw new Error("The line was not prepared");
  const items = await loadStockItems(db, reader.workspaceId, [input.itemId]);
  return {
    description: line.description,
    customerPartNumber: line.customerPartNumber,
    unitCode: items.get(input.itemId)?.unitCode ?? "",
    // Null when no list names it, so the form asks for one.
    unitPrice: reader.prices && line.priceSource ? line.unitPrice : null,
    priceSource: reader.prices ? line.priceSource : null,
  };
}
