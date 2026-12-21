import { addDecimal, compareDecimal } from "@margaya/apps";
import { eq, inArray } from "drizzle-orm";
import { lotTable } from "../database/schema";
import { publishLotsChange, recordEvent } from "../lot/platform";
import { addDays, loadItemLotRules } from "../lot/rules";
import { LOT_RECORD_TYPE } from "../lot/types";
import type { PostingContext } from "../utils/posting";
import type { WorkOrderRow } from "../work-order/service";
import { orderMovements } from "./stock";

// The shelf life of what an order makes, worked out when it is first
// received. A fixed shelf life counts from that day, not from the release
// that gave the lot its number; with "expiry from components" it never goes
// past the earliest expiry of the lots issued to the order. A date someone
// typed by hand is kept unless a component expires sooner.

/** The earliest of two days; null counts as no limit. */
export function earlier(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return a < b ? a : b;
}

/**
 * The expiry a made lot gets. `computed`: whether its expiry is still the
 * one its shelf life gave (and not typed).
 */
export function madeLotExpiry(input: {
  current: string | null;
  computed: boolean;
  madeOn: string;
  shelfLifeDays: number | null;
  componentExpiry: string | null;
}): string | null {
  const own =
    input.computed && input.shelfLifeDays
      ? addDays(input.madeOn, input.shelfLifeDays)
      : input.current;
  return earlier(own, input.componentExpiry);
}

/** The earliest expiry of the lots issued to the order and not returned. */
async function componentExpiry(
  context: PostingContext,
  order: WorkOrderRow,
): Promise<string | null> {
  const issued = new Map<string, string>();
  for (const row of await orderMovements(context.tx, {
    workspaceId: order.workspaceId,
    orderId: order.id,
    kind: "issue",
  })) {
    if (!row.lotId) continue;
    // Issues leave stock: negative ledger rows. What came back cancels out.
    issued.set(
      row.lotId,
      addDecimal(issued.get(row.lotId) ?? "0", row.quantity),
    );
  }
  const used = [...issued]
    .filter(([, quantity]) => compareDecimal(quantity, "0") < 0)
    .map(([lotId]) => lotId);
  if (used.length === 0) return null;
  const rows = await context.tx
    .select({ expiresOn: lotTable.expiresOn })
    .from(lotTable)
    .where(inArray(lotTable.id, used));
  return rows.reduce<string | null>(
    (first, row) => earlier(first, row.expiresOn),
    null,
  );
}

/**
 * Called by the receipt of finished goods for the lots it took. Lots that
 * stock held before keep their dates.
 */
export async function settleMadeExpiry(
  context: PostingContext,
  input: {
    order: WorkOrderRow;
    lotIds: readonly string[];
    receivedOn: string;
    /** The lots that were in stock before this receipt. */
    receivedBefore: ReadonlySet<string>;
    userId: string;
  },
): Promise<void> {
  const { order } = input;
  const fresh = [...new Set(input.lotIds)].filter(
    (id) => !input.receivedBefore.has(id),
  );
  if (fresh.length === 0) return;
  const rules = (
    await loadItemLotRules(context.tx, order.workspaceId, [order.itemId])
  ).get(order.itemId);
  if (!rules) return;
  const fixed = rules.shelfLifeMode === "fixed" ? rules.shelfLifeDays : null;
  if (!fixed && !rules.expiryFromComponents) return;
  const components = rules.expiryFromComponents
    ? await componentExpiry(context, order)
    : null;
  const lots = await context.tx
    .select({
      id: lotTable.id,
      workOrderId: lotTable.workOrderId,
      manufacturedOn: lotTable.manufacturedOn,
      expiresOn: lotTable.expiresOn,
    })
    .from(lotTable)
    .where(inArray(lotTable.id, fresh));
  const changed: string[] = [];
  for (const lot of lots) {
    // Only lots this order numbered: a lot named by hand keeps its dates.
    if (lot.workOrderId !== order.id) continue;
    const computed =
      fixed !== null &&
      (lot.expiresOn === null ||
        (lot.manufacturedOn !== null &&
          lot.expiresOn === addDays(lot.manufacturedOn, fixed)));
    const expiresOn = madeLotExpiry({
      current: lot.expiresOn,
      computed,
      madeOn: input.receivedOn,
      shelfLifeDays: fixed,
      componentExpiry: components,
    });
    const manufacturedOn = input.receivedOn;
    if (expiresOn === lot.expiresOn && manufacturedOn === lot.manufacturedOn) {
      continue;
    }
    await context.tx
      .update(lotTable)
      .set({ expiresOn, manufacturedOn, updatedAt: new Date() })
      .where(eq(lotTable.id, lot.id));
    await recordEvent(context.tx, {
      workspaceId: order.workspaceId,
      recordType: LOT_RECORD_TYPE,
      recordId: lot.id,
      action: "expiry_calculated",
      actorId: input.userId,
      changes: {
        expiresOn: { from: lot.expiresOn, to: expiresOn },
        manufacturedOn: { from: lot.manufacturedOn, to: manufacturedOn },
        ...(components && expiresOn === components
          ? { fromComponents: true }
          : {}),
      },
    });
    changed.push(lot.id);
  }
  if (changed.length > 0) {
    context.afterCommit(() =>
      publishLotsChange({ workspaceId: order.workspaceId, lotIds: changed }),
    );
  }
}

/** The lots of the order that a standing receipt took into stock. */
export async function receivedLots(
  context: PostingContext,
  order: WorkOrderRow,
): Promise<Set<string>> {
  const totals = new Map<string, string>();
  for (const row of await orderMovements(context.tx, {
    workspaceId: order.workspaceId,
    orderId: order.id,
    kind: "receipt",
  })) {
    if (!row.lotId) continue;
    totals.set(
      row.lotId,
      addDecimal(totals.get(row.lotId) ?? "0", row.quantity),
    );
  }
  return new Set(
    [...totals]
      .filter(([, quantity]) => compareDecimal(quantity, "0") > 0)
      .map(([lotId]) => lotId),
  );
}
