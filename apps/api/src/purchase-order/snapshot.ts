import { roundDecimal } from "@margaya/apps";
import { eq, inArray } from "drizzle-orm";
import { addressLines } from "../company-profile/service";
import {
  type Incoterm,
  itemTable,
  siteTable,
  supplierContactTable,
  supplierLocationTable,
  supplierTable,
  unitTable,
  userTable,
} from "../database/schema";
import { loadTaxCodes } from "../finance/tax-codes";
import type { Executor } from "../inventory/catalog";
import type { OrderLineRow, OrderRow } from "./core";
import { orderTotals } from "./money";
import type { OrderLineKind } from "./types";

// What an order says, in words and numbers, at one moment. Every release
// stores one as the revision; the PDF, the supplier's page and "drop this
// change" read it, so they show what was agreed, not what is being edited.
//
// It holds prices: never send it to a client as it is (see response.ts and
// supplierView below). It never holds the internal notes.

export type OrderSnapshot = {
  version: 1;
  number: string;
  revision: number;
  currency: string;
  orderDate: string | null;
  requiredDate: string | null;
  promisedDate: string | null;
  supplierReference: string | null;
  paymentTerms: string | null;
  /** Absent on revisions made before shipping terms existed. */
  shippingMethod?: string | null;
  incoterm?: Incoterm | null;
  carrier?: string | null;
  supplierNotes: string | null;
  shippingCost: string;
  taxAmount: string;
  subtotal: string;
  total: string;
  supplier: {
    id: string;
    name: string;
    accountNumber: string | null;
    address: string[];
  };
  contact: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
  } | null;
  locationId: string | null;
  shipToSiteId: string | null;
  /** The site's name, or the typed address. */
  shipTo: string | null;
  shipToText: string | null;
  buyer: { name: string; email: string } | null;
  lines: SnapshotLine[];
  /** Tax per code; absent on revisions made before codes existed. */
  taxes?: { code: string; rate: string; base: string; tax: string }[];
};

export type SnapshotLine = {
  id: string;
  position: number;
  kind: OrderLineKind;
  itemId: string | null;
  itemNumber: string | null;
  description: string;
  supplierPartNumber: string | null;
  quantity: string;
  unitId: string | null;
  unitCode: string | null;
  conversionFactor: string;
  unitPrice: string;
  setupPrice: string;
  amount: string;
  requiredDate: string | null;
  promisedDate: string | null;
  taskId: string | null;
  note: string | null;
};

export function itemNumber(item: { number: string; revision: string }) {
  return item.revision ? `${item.number} ${item.revision}` : item.number;
}

/** Item numbers and unit codes of the lines, by id. */
export async function lineNames(
  executor: Executor,
  lines: readonly Pick<OrderLineRow, "itemId" | "unitId">[],
) {
  const itemIds = [...new Set(lines.flatMap((line) => line.itemId ?? []))];
  const unitIds = [...new Set(lines.flatMap((line) => line.unitId ?? []))];
  const items = itemIds.length
    ? await executor
        .select({
          id: itemTable.id,
          number: itemTable.number,
          revision: itemTable.revision,
          name: itemTable.name,
          tracking: itemTable.tracking,
          unitId: itemTable.unitId,
          unitCode: unitTable.code,
        })
        .from(itemTable)
        .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
        .where(inArray(itemTable.id, itemIds))
    : [];
  const units = unitIds.length
    ? await executor
        .select({ id: unitTable.id, code: unitTable.code })
        .from(unitTable)
        .where(inArray(unitTable.id, unitIds))
    : [];
  return {
    items: new Map(items.map((item) => [item.id, item])),
    units: new Map(units.map((unit) => [unit.id, unit.code])),
  };
}

export async function buildSnapshot(
  executor: Executor,
  order: OrderRow,
  lines: readonly OrderLineRow[],
): Promise<OrderSnapshot> {
  const [supplier] = await executor
    .select({
      id: supplierTable.id,
      name: supplierTable.name,
      accountNumber: supplierTable.accountNumber,
    })
    .from(supplierTable)
    .where(eq(supplierTable.id, order.supplierId));
  const [contact] = order.contactId
    ? await executor
        .select({
          id: supplierContactTable.id,
          name: supplierContactTable.name,
          email: supplierContactTable.email,
          phone: supplierContactTable.phone,
        })
        .from(supplierContactTable)
        .where(eq(supplierContactTable.id, order.contactId))
    : [];
  const [location] = order.locationId
    ? await executor
        .select()
        .from(supplierLocationTable)
        .where(eq(supplierLocationTable.id, order.locationId))
    : [];
  const [site] = order.shipToSiteId
    ? await executor
        .select({ name: siteTable.name })
        .from(siteTable)
        .where(eq(siteTable.id, order.shipToSiteId))
    : [];
  const [buyer] = order.buyerId
    ? await executor
        .select({ name: userTable.name, email: userTable.email })
        .from(userTable)
        .where(eq(userTable.id, order.buyerId))
    : [];
  const { items, units } = await lineNames(executor, lines);
  const totals = orderTotals({ ...order, lines });
  const taxCodes = await loadTaxCodes(
    executor,
    order.workspaceId,
    totals.taxes.flatMap((row) => row.taxCodeId ?? []),
  );
  return {
    version: 1,
    taxes: totals.taxes.map((row) => ({
      code: row.taxCodeId ? (taxCodes.get(row.taxCodeId)?.code ?? "") : "",
      rate: roundDecimal(row.rate, 3),
      base: row.base,
      tax: row.tax,
    })),
    number: order.number,
    revision: order.revision,
    currency: order.currency,
    orderDate: order.orderDate,
    requiredDate: order.requiredDate,
    promisedDate: order.promisedDate,
    supplierReference: order.supplierReference,
    paymentTerms: order.paymentTerms,
    shippingMethod: order.shippingMethod,
    incoterm: order.incoterm,
    carrier: order.carrier,
    supplierNotes: order.supplierNotes,
    shippingCost: totals.shippingCost,
    taxAmount: totals.taxAmount,
    subtotal: totals.subtotal,
    total: totals.total,
    supplier: {
      id: order.supplierId,
      name: supplier?.name ?? "",
      accountNumber: supplier?.accountNumber ?? null,
      address: location ? addressLines(location) : [],
    },
    contact: contact ?? null,
    locationId: order.locationId,
    shipToSiteId: order.shipToSiteId,
    shipTo: order.shipToText ?? site?.name ?? null,
    shipToText: order.shipToText,
    buyer: buyer ?? null,
    lines: lines.map((line, index) => {
      const item = line.itemId ? items.get(line.itemId) : undefined;
      return {
        id: line.id,
        position: line.position,
        kind: line.kind,
        itemId: line.itemId,
        itemNumber: item ? itemNumber(item) : null,
        description: line.description,
        supplierPartNumber: line.supplierPartNumber,
        quantity: roundDecimal(line.quantity),
        unitId: line.unitId,
        unitCode: line.unitId ? (units.get(line.unitId) ?? null) : null,
        conversionFactor: roundDecimal(line.conversionFactor, 12),
        unitPrice: roundDecimal(line.unitPrice),
        setupPrice: roundDecimal(line.setupPrice, 4),
        amount: totals.lineAmounts[index] ?? "0",
        requiredDate: line.requiredDate,
        promisedDate: line.promisedDate,
        taskId: line.taskId,
        note: line.note,
      };
    }),
  };
}

/** A stored revision, read back. */
export function readSnapshot(value: Record<string, unknown>): OrderSnapshot {
  return value as unknown as OrderSnapshot;
}
