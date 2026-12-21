import {
  compareDecimal,
  divideDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { and, count, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type { Executor } from "../approval-policy/service";
import {
  itemTable,
  purchasingSettingsTable,
  supplierContactTable,
  supplierItemPriceTable,
  supplierItemTable,
  supplierTable,
} from "../database/schema";
import { publishPurchasingChange, recordEvent } from "../purchasing/platform";
import { SUPPLIER_RECORD_TYPE } from "../purchasing/types";
import type { PostingContext, PostingProblem } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { SUPPLIER_NOT_FOUND } from "./types";

// What orders and quotes ask about a supplier (the contract with the
// purchase-order and rfq folders). Quantities and prices here are in the
// supplier item's purchase unit.

export type SupplierRow = typeof supplierTable.$inferSelect;

/** The supplier, or 404 when it isn't in this workspace. */
export async function loadSupplier(
  executor: Executor,
  workspaceId: string,
  supplierId: string,
): Promise<SupplierRow> {
  const [row] = await executor
    .select()
    .from(supplierTable)
    .where(
      and(
        eq(supplierTable.id, supplierId),
        eq(supplierTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: SUPPLIER_NOT_FOUND });
  return row;
}

/**
 * What stops, or questions, an order to this supplier. Inactive and rejected
 * suppliers always block. A supplier nobody approved blocks only when the
 * workspace requires approval; one waiting for approval warns otherwise.
 */
export async function supplierOrderProblems(
  executor: Executor,
  input: { workspaceId: string; supplierId: string },
): Promise<PostingProblem[]> {
  const supplier = await loadSupplier(
    executor,
    input.workspaceId,
    input.supplierId,
  );
  const [settings] = await executor
    .select({
      requireApprovedSupplier: purchasingSettingsTable.requireApprovedSupplier,
      requireSupplierContact: purchasingSettingsTable.requireSupplierContact,
    })
    .from(purchasingSettingsTable)
    .where(eq(purchasingSettingsTable.workspaceId, input.workspaceId))
    .limit(1);
  const target = { type: SUPPLIER_RECORD_TYPE, id: supplier.id };
  const values = { supplier: supplier.name };
  const problems: PostingProblem[] = [];
  if (supplier.status === "inactive") {
    problems.push({
      code: "supplier_inactive",
      severity: "block",
      message: `${supplier.name} is not in use. Turn the supplier back on first.`,
      values,
      target,
    });
  } else if (supplier.status === "rejected") {
    problems.push({
      code: "supplier_rejected",
      severity: "block",
      message: `${supplier.name} was rejected as a supplier.`,
      values,
      target,
    });
  } else if (settings?.requireApprovedSupplier && !supplier.approvedAt) {
    problems.push({
      code: "supplier_not_approved",
      severity: "block",
      message: `${supplier.name} is not approved yet, and this workspace orders from approved suppliers only.`,
      values,
      target,
    });
  } else if (supplier.status === "pending") {
    problems.push({
      code: "supplier_approval_pending",
      severity: "warn",
      message: `${supplier.name} is still waiting for approval.`,
      values,
      target,
    });
  }
  if (settings?.requireSupplierContact) {
    const [contacts] = await executor
      .select({ value: count() })
      .from(supplierContactTable)
      .where(eq(supplierContactTable.supplierId, supplier.id));
    if ((contacts?.value ?? 0) === 0) {
      problems.push({
        code: "supplier_contact_missing",
        severity: "block",
        message: `Add a contact person to ${supplier.name} first.`,
        values,
        target,
      });
    }
  }
  return problems;
}

/**
 * The price of a quantity: the highest price break at or below it, in the
 * order's currency and valid on `date` (YYYY-MM-DD). Null when the supplier
 * has no price for it; prices are never converted between currencies.
 */
export async function bestSupplierPrice(
  executor: Executor,
  input: {
    supplierId: string;
    itemId: string;
    quantity: string;
    currency: string;
    date: string;
  },
): Promise<{ unitPrice: string; quantity: string; source: string } | null> {
  const [row] = await executor
    .select({
      unitPrice: sql<string>`trim_scale(${supplierItemPriceTable.unitPrice})::text`,
      quantity: sql<string>`trim_scale(${supplierItemPriceTable.minQuantity})::text`,
      source: supplierItemPriceTable.source,
    })
    .from(supplierItemPriceTable)
    .innerJoin(
      supplierItemTable,
      eq(supplierItemTable.id, supplierItemPriceTable.supplierItemId),
    )
    .where(
      and(
        eq(supplierItemTable.supplierId, input.supplierId),
        eq(supplierItemTable.itemId, input.itemId),
        eq(supplierItemTable.active, true),
        eq(supplierItemPriceTable.currency, input.currency.toUpperCase()),
        sql`${supplierItemPriceTable.minQuantity} <= ${input.quantity}::numeric`,
        sql`(${supplierItemPriceTable.validFrom} is null or ${supplierItemPriceTable.validFrom} <= ${input.date}::date)`,
      ),
    )
    .orderBy(sql`${supplierItemPriceTable.minQuantity} desc`)
    .limit(1);
  return row ?? null;
}

/**
 * Lines in the order their prices are saved in. Each save locks the supplier's
 * item, so two saves at once must take the items in the same order.
 */
export function inItemOrder<Line extends { itemId: string | null }>(
  lines: readonly Line[],
): Line[] {
  return [...lines].sort((a, b) =>
    (a.itemId ?? "") < (b.itemId ?? "") ? -1 : 1,
  );
}

/**
 * Saves a price from a quote or an order to the supplier's item, adding the
 * item to the supplier when it is new there. The price break of the same
 * quantity and currency is replaced. Never makes the supplier the preferred
 * one. When the line was in another purchase unit than the supplier item's,
 * pass its `conversionFactor` and the price is converted.
 */
export type SupplierPriceInput = {
  workspaceId: string;
  userId: string | null;
  supplierId: string;
  itemId: string;
  quantity: string;
  unitPrice: string;
  currency: string;
  source: "quote" | "order";
  sourceId: string;
  /** The line's purchase unit and factor; the supplier item's by default. */
  purchaseUnitId?: string | null;
  conversionFactor?: string;
  supplierPartNumber?: string | null;
  /** Given: replaces the supplier item's lead time too. */
  leadTimeDays?: number | null;
};

/** A line's quantity and price, in the supplier item's own purchase unit. */
function inSupplierUnit(
  input: Pick<
    SupplierPriceInput,
    "quantity" | "unitPrice" | "conversionFactor"
  >,
  supplierFactor: string,
): { quantity: string; unitPrice: string } {
  const factor = input.conversionFactor ?? supplierFactor;
  if (compareDecimal(factor, supplierFactor, 12) === 0) {
    return { quantity: input.quantity, unitPrice: input.unitPrice };
  }
  // Per line unit -> per own unit -> per the supplier item's unit.
  return {
    quantity: divideDecimal(
      multiplyDecimal(input.quantity, factor, 12),
      supplierFactor,
    ),
    unitPrice: divideDecimal(
      multiplyDecimal(input.unitPrice, supplierFactor, 12),
      factor,
    ),
  };
}

export async function recordSupplierPrice(
  context: PostingContext,
  input: SupplierPriceInput,
): Promise<void> {
  const { tx } = context;
  const supplier = await loadSupplier(tx, input.workspaceId, input.supplierId);
  const [item] = await tx
    .select({ id: itemTable.id, number: itemTable.number })
    .from(itemTable)
    .where(
      and(
        eq(itemTable.id, input.itemId),
        eq(itemTable.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  if (!item) throw new HTTPException(404, { message: "Item not found" });

  await tx
    .insert(supplierItemTable)
    .values({
      workspaceId: input.workspaceId,
      supplierId: supplier.id,
      itemId: item.id,
      supplierPartNumber: input.supplierPartNumber ?? null,
      purchaseUnitId: input.purchaseUnitId ?? null,
      conversionFactor: input.conversionFactor ?? "1",
      leadTimeDays: input.leadTimeDays ?? null,
    })
    .onConflictDoNothing();
  const [supplierItem] = await tx
    .select({
      id: supplierItemTable.id,
      conversionFactor: supplierItemTable.conversionFactor,
      leadTimeDays: supplierItemTable.leadTimeDays,
    })
    .from(supplierItemTable)
    .where(
      and(
        eq(supplierItemTable.supplierId, supplier.id),
        eq(supplierItemTable.itemId, item.id),
      ),
    )
    .for("update")
    .limit(1);
  if (!supplierItem) throw new Error("The supplier item was not saved");

  const { quantity, unitPrice } = inSupplierUnit(
    input,
    supplierItem.conversionFactor,
  );
  if (
    input.leadTimeDays != null &&
    input.leadTimeDays !== supplierItem.leadTimeDays
  ) {
    await tx
      .update(supplierItemTable)
      .set({ leadTimeDays: input.leadTimeDays })
      .where(eq(supplierItemTable.id, supplierItem.id));
  }
  const validFrom = await workspaceToday(input.workspaceId);
  const price = {
    unitPrice,
    source: input.source,
    sourceId: input.sourceId,
    validFrom,
    createdBy: input.userId,
  };
  await tx
    .insert(supplierItemPriceTable)
    .values({
      workspaceId: input.workspaceId,
      supplierItemId: supplierItem.id,
      minQuantity: quantity,
      currency: input.currency.toUpperCase(),
      ...price,
    })
    .onConflictDoUpdate({
      target: [
        supplierItemPriceTable.supplierItemId,
        supplierItemPriceTable.currency,
        supplierItemPriceTable.minQuantity,
      ],
      set: { ...price, updatedAt: new Date() },
    });
  // The history names the item and quantity, never the price.
  await recordEvent(tx, {
    workspaceId: input.workspaceId,
    recordType: SUPPLIER_RECORD_TYPE,
    recordId: supplier.id,
    action: "price_saved",
    actorId: input.userId,
    changes: { item: item.number, quantity, source: input.source },
  });
  context.afterCommit(() =>
    publishPurchasingChange({
      workspaceId: input.workspaceId,
      recordType: SUPPLIER_RECORD_TYPE,
      recordId: supplier.id,
    }),
  );
}

export type SupplierPriceChange = {
  itemId: string;
  itemNumber: string;
  itemName: string;
  /** In the supplier item's purchase unit. */
  minQuantity: string;
  currency: string;
  /** Null: a new price break. */
  currentPrice: string | null;
  newPrice: string;
  currentLeadTimeDays: number | null;
  /** Null: the lead time stays. */
  newLeadTimeDays: number | null;
  /** The item is not on the supplier's list yet. */
  newItem: boolean;
};

/**
 * What `recordSupplierPrice` would change for each input, without writing:
 * the person sees the old and the new price and lead time before applying.
 * Inputs that change nothing are left out.
 */
export async function previewSupplierPrices(
  executor: Executor,
  inputs: readonly Omit<SupplierPriceInput, "userId" | "source" | "sourceId">[],
): Promise<SupplierPriceChange[]> {
  const changes: SupplierPriceChange[] = [];
  for (const input of inputs) {
    const [row] = await executor
      .select({
        itemNumber: itemTable.number,
        itemName: itemTable.name,
        supplierItemId: supplierItemTable.id,
        conversionFactor: supplierItemTable.conversionFactor,
        leadTimeDays: supplierItemTable.leadTimeDays,
      })
      .from(itemTable)
      .leftJoin(
        supplierItemTable,
        and(
          eq(supplierItemTable.itemId, itemTable.id),
          eq(supplierItemTable.supplierId, input.supplierId),
        ),
      )
      .where(
        and(
          eq(itemTable.id, input.itemId),
          eq(itemTable.workspaceId, input.workspaceId),
        ),
      )
      .limit(1);
    if (!row) continue;
    const factor = row.conversionFactor ?? input.conversionFactor ?? "1";
    const { quantity, unitPrice } = inSupplierUnit(input, factor);
    const currency = input.currency.toUpperCase();
    let currentPrice: string | null = null;
    if (row.supplierItemId) {
      const prices = await executor
        .select({
          minQuantity: supplierItemPriceTable.minQuantity,
          unitPrice: supplierItemPriceTable.unitPrice,
        })
        .from(supplierItemPriceTable)
        .where(
          and(
            eq(supplierItemPriceTable.supplierItemId, row.supplierItemId),
            eq(supplierItemPriceTable.currency, currency),
          ),
        );
      currentPrice =
        prices.find(
          (price) => compareDecimal(price.minQuantity, quantity) === 0,
        )?.unitPrice ?? null;
    }
    const leadChanges =
      input.leadTimeDays != null &&
      input.leadTimeDays !== (row.leadTimeDays ?? null);
    const priceChanges =
      currentPrice === null || compareDecimal(currentPrice, unitPrice) !== 0;
    if (!leadChanges && !priceChanges) continue;
    changes.push({
      itemId: input.itemId,
      itemNumber: row.itemNumber,
      itemName: row.itemName,
      minQuantity: roundDecimal(quantity),
      currency,
      currentPrice: currentPrice && roundDecimal(currentPrice),
      newPrice: roundDecimal(unitPrice),
      currentLeadTimeDays: row.leadTimeDays ?? null,
      newLeadTimeDays: leadChanges ? (input.leadTimeDays ?? null) : null,
      newItem: row.supplierItemId === null,
    });
  }
  return changes;
}
