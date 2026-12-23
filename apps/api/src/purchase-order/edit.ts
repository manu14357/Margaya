import { compareDecimal, roundDecimal } from "@margaya/apps";
import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  type Incoterm,
  purchaseOrderLineTable,
  workspaceUserTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { loadSupplier, supplierOrderProblems } from "../supplier/lookup";
import { assertPreflight } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { assertAllowed, type OrderCall, onOrder } from "./action";
import {
  announceOrder,
  loadOrder,
  type OrderLineRow,
  type OrderRow,
  orderHistory,
  saveOrder,
} from "./core";
import {
  assertShipToSite,
  supplierContactId,
  supplierLocationId,
} from "./create";
import { bad, type OrderLineInput, prepareLine } from "./lines";
import { currencyAmount } from "./money";
import { lineNames } from "./snapshot";
import { stateAllows } from "./status";
import { LINE_NOT_FOUND, MAX_LINES } from "./types";

// Writing an order's header and lines. Three sets of fields:
//
// - notes for us, the buyer, the project and the supplier's own reference:
//   any time;
// - promised dates: while goods are still to come;
// - everything the supplier agreed to: in a draft, or while a released order
//   is being changed. The supplier and the currency are fixed once the order
//   was released; a line's item and unit once something arrived on it.

export type OrderPatch = {
  supplierId?: string;
  contactId?: string | null;
  locationId?: string | null;
  currency?: string;
  orderDate?: string | null;
  requiredDate?: string | null;
  promisedDate?: string | null;
  supplierReference?: string | null;
  shipToSiteId?: string | null;
  shipToText?: string | null;
  paymentTerms?: string | null;
  shippingMethod?: string | null;
  incoterm?: Incoterm | null;
  carrier?: string | null;
  internalNotes?: string | null;
  supplierNotes?: string | null;
  shippingCost?: string;
  taxAmount?: string;
  /** The caller checked the person may see this project. */
  projectId?: string | null;
  buyerId?: string | null;
  changeReason?: string;
};

const AGREED_FIELDS = [
  "supplierId",
  "contactId",
  "locationId",
  "currency",
  "orderDate",
  "requiredDate",
  "shipToSiteId",
  "shipToText",
  "paymentTerms",
  "shippingMethod",
  "incoterm",
  "carrier",
  "supplierNotes",
  "shippingCost",
  "taxAmount",
  "changeReason",
] as const satisfies readonly (keyof OrderPatch)[];

const text = (value: string | null | undefined) =>
  value === undefined ? undefined : value?.trim() || null;

async function assertMember(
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
  if (!member) bad("buyerId: not a member of this workspace");
}

/** The supplier's own fields, when the supplier or one of them changes. */
async function supplierFields(
  executor: Executor,
  order: OrderRow,
  patch: OrderPatch,
): Promise<Partial<OrderRow>> {
  const next: Partial<OrderRow> = {};
  const supplierId = patch.supplierId ?? order.supplierId;
  const moved = supplierId !== order.supplierId;
  if (moved) {
    if (order.revision > 0) {
      bad("supplierId: a released order keeps its supplier");
    }
    const supplier = await loadSupplier(
      executor,
      order.workspaceId,
      supplierId,
    );
    assertPreflight(
      (
        await supplierOrderProblems(executor, {
          workspaceId: order.workspaceId,
          supplierId,
        })
      ).filter(
        ({ code }) =>
          code === "supplier_inactive" || code === "supplier_rejected",
      ),
    );
    next.supplierId = supplier.id;
    if (patch.paymentTerms === undefined) {
      next.paymentTerms = supplier.paymentTerms ?? order.paymentTerms;
    }
    // Shipping terms follow the new supplier unless given.
    if (patch.shippingMethod === undefined) {
      next.shippingMethod = supplier.shippingMethod;
    }
    if (patch.incoterm === undefined) next.incoterm = supplier.incoterm;
    if (patch.carrier === undefined) next.carrier = supplier.carrier;
  }
  // A new supplier starts with its own default contact and address.
  if (moved || patch.contactId !== undefined) {
    next.contactId = await supplierContactId(
      executor,
      supplierId,
      patch.contactId,
    );
  }
  if (moved || patch.locationId !== undefined) {
    next.locationId = await supplierLocationId(
      executor,
      supplierId,
      patch.locationId,
    );
  }
  return next;
}

export async function updateOrder(
  call: OrderCall & { patch: OrderPatch },
): Promise<void> {
  const { patch, userId } = call;
  await onOrder(call, "order_update", async (order, lines, context) => {
    const { tx } = context;
    const { workspaceId } = order;
    const editing = stateAllows("edit", order, lines);
    if (!editing && AGREED_FIELDS.some((field) => patch[field] !== undefined)) {
      assertAllowed("edit", order, lines);
    }
    if (patch.promisedDate !== undefined && !editing) {
      assertAllowed("set_promised", order, lines);
    }
    const currency = (patch.currency ?? order.currency).toUpperCase();
    if (currency !== order.currency && order.revision > 0) {
      bad("currency: a released order keeps its currency");
    }
    if (patch.shipToSiteId && patch.shipToSiteId !== order.shipToSiteId) {
      await assertShipToSite(tx, workspaceId, patch.shipToSiteId);
    }
    if (patch.buyerId && patch.buyerId !== order.buyerId) {
      await assertMember(tx, workspaceId, patch.buyerId);
    }
    const set: Partial<OrderRow> = {
      paymentTerms: text(patch.paymentTerms),
      shippingMethod: text(patch.shippingMethod),
      incoterm: patch.incoterm,
      carrier: text(patch.carrier),
      ...(await supplierFields(tx, order, patch)),
      currency,
      orderDate: patch.orderDate,
      requiredDate: patch.requiredDate,
      promisedDate: patch.promisedDate,
      supplierReference: text(patch.supplierReference),
      shipToSiteId: patch.shipToSiteId,
      shipToText: text(patch.shipToText),
      internalNotes: text(patch.internalNotes),
      supplierNotes: text(patch.supplierNotes),
      projectId: patch.projectId,
      buyerId: patch.buyerId,
      // Checked again in a new currency: yen have no decimals.
      shippingCost: currencyAmount(
        patch.shippingCost ?? roundDecimal(order.shippingCost, 4),
        currency,
        "shippingCost",
      ),
      taxAmount: currencyAmount(
        patch.taxAmount ?? roundDecimal(order.taxAmount, 4),
        currency,
        "taxAmount",
      ),
      ...(patch.changeReason !== undefined && order.amending
        ? { changeReason: text(patch.changeReason) }
        : {}),
    };
    const changed = (Object.keys(set) as (keyof OrderRow)[]).filter((field) => {
      const value = set[field];
      if (value === undefined) return false;
      if (field === "shippingCost" || field === "taxAmount") {
        return compareDecimal(String(value), order[field], 4) !== 0;
      }
      return value !== order[field];
    });
    if (changed.length === 0) return;
    await saveOrder(tx, order, {
      ...Object.fromEntries(changed.map((field) => [field, set[field]])),
      updatedBy: userId,
    });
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

async function pricingOf(executor: Executor, order: OrderRow) {
  return {
    workspaceId: order.workspaceId,
    supplierId: order.supplierId,
    currency: order.currency,
    date: await workspaceToday(order.workspaceId, executor),
  };
}

export async function addLines(
  call: OrderCall & { lines: readonly OrderLineInput[] },
): Promise<{ lineIds: string[] }> {
  const { result } = await onOrder(
    call,
    "order_add_lines",
    async (order, lines, context) => {
      const { tx } = context;
      assertAllowed("edit", order, lines);
      if (lines.length + call.lines.length > MAX_LINES) {
        bad(`An order has at most ${MAX_LINES} lines`);
      }
      const pricing = await pricingOf(tx, order);
      let position = Math.max(-1, ...lines.map((line) => line.position));
      const values = [];
      for (const line of call.lines) {
        position += 1;
        values.push({
          ...(await prepareLine(tx, pricing, line)),
          workspaceId: order.workspaceId,
          orderId: order.id,
          position,
        });
      }
      const rows = await tx
        .insert(purchaseOrderLineTable)
        .values(values)
        .returning({ id: purchaseOrderLineTable.id });
      await saveOrder(tx, order, { updatedBy: call.userId });
      await orderHistory(tx, order, "lines_added", call.userId, {
        lines: values.map((line) => line.description),
      });
      announceOrder(context, order);
      return { lineIds: rows.map((row) => row.id) };
    },
  );
  return result;
}

/** The whole line as it would be typed, with the patch on top. */
function mergedLine(line: OrderLineRow, patch: Partial<OrderLineInput>) {
  const itemId = patch.itemId !== undefined ? patch.itemId : line.itemId;
  if (itemId !== line.itemId) {
    // Another item: its own name, unit and price, unless they are given.
    return {
      quantity: roundDecimal(line.quantity),
      requiredDate: line.requiredDate,
      promisedDate: line.promisedDate,
      taskId: line.taskId,
      note: line.note,
      ...patch,
      itemId,
      kind: patch.kind ?? (itemId ? ("item" as const) : ("text" as const)),
    };
  }
  const unitChanges =
    patch.unitId !== undefined && patch.unitId !== line.unitId;
  return {
    kind: line.kind,
    description: line.description,
    supplierPartNumber: line.supplierPartNumber,
    quantity: roundDecimal(line.quantity),
    unitId: line.unitId,
    // A new unit needs its own factor, found again.
    conversionFactor:
      unitChanges || !line.itemId ? null : line.conversionFactor,
    unitPrice: line.unitPrice,
    setupPrice: line.setupPrice,
    requiredDate: line.requiredDate,
    promisedDate: line.promisedDate,
    taskId: line.taskId,
    note: line.note,
    ...patch,
    itemId,
  };
}

/** Whether `next` would cost another amount, or buy something else. */
function pricedOtherwise(
  line: OrderLineRow,
  next: Awaited<ReturnType<typeof prepareLine>>,
): boolean {
  return (
    next.itemId !== line.itemId ||
    next.kind !== line.kind ||
    next.unitId !== line.unitId ||
    compareDecimal(next.conversionFactor, line.conversionFactor, 12) !== 0 ||
    compareDecimal(next.quantity, line.quantity) !== 0 ||
    compareDecimal(next.unitPrice, line.unitPrice) !== 0 ||
    compareDecimal(next.setupPrice, line.setupPrice, 4) !== 0
  );
}

export async function updateLine(
  call: OrderCall & { lineId: string; patch: Partial<OrderLineInput> },
): Promise<void> {
  const { patch, userId } = call;
  await onOrder(call, "order_update_line", async (order, lines, context) => {
    const { tx } = context;
    const line = lineOf(lines, call.lineId);
    const fields = Object.keys(patch).filter(
      (key) => patch[key as keyof OrderLineInput] !== undefined,
    );
    if (fields.length === 0) return;
    const onlyPromised = fields.every((field) => field === "promisedDate");
    if (onlyPromised && !stateAllows("edit", order, lines)) {
      assertAllowed("set_promised", order, lines);
      await tx
        .update(purchaseOrderLineTable)
        .set({ promisedDate: patch.promisedDate, updatedAt: new Date() })
        .where(eq(purchaseOrderLineTable.id, line.id));
    } else {
      assertAllowed("edit", order, lines);
      const next = await prepareLine(
        tx,
        await pricingOf(tx, order),
        mergedLine(line, patch),
      );
      if (line.shortClosedAt && pricedOtherwise(line, next)) {
        throw new HTTPException(409, {
          message:
            "This line was closed short, so its item, quantity and price stay as they are. Add a new line instead",
        });
      }
      if (compareDecimal(line.receivedQuantity, "0") > 0) {
        if (
          next.itemId !== line.itemId ||
          next.kind !== line.kind ||
          next.unitId !== line.unitId ||
          compareDecimal(next.conversionFactor, line.conversionFactor, 12) !== 0
        ) {
          throw new HTTPException(409, {
            message:
              "Some of this line has arrived, so its item and unit stay as they are",
          });
        }
        // More than was ordered may have arrived; only going lower is refused.
        if (
          compareDecimal(next.quantity, line.quantity) < 0 &&
          compareDecimal(next.quantity, line.receivedQuantity) < 0
        ) {
          throw new HTTPException(409, {
            message: `${roundDecimal(line.receivedQuantity)} of this line has arrived, so the quantity can't go below that`,
          });
        }
      }
      await tx
        .update(purchaseOrderLineTable)
        .set({ ...next, updatedAt: new Date() })
        .where(eq(purchaseOrderLineTable.id, line.id));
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
    assertAllowed("edit", order, lines);
    const line = lineOf(lines, call.lineId);
    if (compareDecimal(line.receivedQuantity, "0") > 0) {
      throw new HTTPException(409, {
        message:
          "Some of this line has arrived, so it can't be removed. Close it short instead",
      });
    }
    // The last revision doesn't know it was closed, so dropping the change
    // would bring it back open.
    if (order.amending && line.shortClosedAt) {
      throw new HTTPException(409, {
        message:
          "This line was closed short, so it stays on the order. Only what arrived is paid for",
      });
    }
    await tx
      .delete(purchaseOrderLineTable)
      .where(eq(purchaseOrderLineTable.id, line.id));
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
    assertAllowed("edit", order, lines);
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
        .update(purchaseOrderLineTable)
        .set({ position })
        .where(eq(purchaseOrderLineTable.id, lineId));
    }
    await saveOrder(tx, order, { updatedBy: call.userId });
    announceOrder(context, order);
  });
}

/** What the form of a new item line starts with, before it is saved. */
export async function lineDefaults(
  reader: { workspaceId: string; orderId: string; prices: boolean },
  input: { itemId: string; quantity?: string; unitId?: string },
) {
  const order = await loadOrder(db, reader.workspaceId, reader.orderId);
  const line = await prepareLine(db, await pricingOf(db, order), {
    ...input,
    quantity: input.quantity ?? "1",
  });
  const { items, units } = await lineNames(db, [line]);
  return {
    description: line.description,
    supplierPartNumber: line.supplierPartNumber,
    unitId: line.unitId,
    unitCode: line.unitId ? (units.get(line.unitId) ?? null) : null,
    itemUnitCode: items.get(input.itemId)?.unitCode ?? "",
    conversionFactor: line.conversionFactor,
    unitPrice: reader.prices ? line.unitPrice : null,
  };
}
