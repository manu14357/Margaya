import {
  addDecimal,
  compareDecimal,
  fitsQuantityColumn,
  multiplyDecimal,
} from "@margaya/apps";
import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { inventoryBalanceTable, postingKeyTable } from "../database/schema";
import { loadBins, loadStockItems, type StockItem } from "../inventory/catalog";
import { takeNextNumber } from "../inventory/platform";
import {
  DOCUMENT_SEQUENCE_KEYS,
  STOCK_DOCUMENT_RECORD_TYPE,
} from "../inventory/types";
import { lockLots } from "../lot/holds";
import {
  findLotsByNumber,
  isTracked,
  type LotQuantity,
  type LotRow,
  loadLots,
} from "../lot/service";
import { assertNotTooLarge, assertQuantityFitsItem } from "../unit/service";
import { type Transaction, withSafePosting } from "../utils/posting";
import { submitDocument } from "./approval";
import { approvalProblem } from "./approval-rule";
import { createDraftIn, deleteDraft } from "./drafts";
import { assertBinAt } from "./lines";
import { type DocumentRef, postLocked, refOf } from "./post";
import { findDocument } from "./store";
import type { AdjustMode } from "./types";

// One-step postings: a move from one bin to another, and one adjustment.
// Both leave an ordinary document behind, so they are listed, voided and
// corrected like any other.

type QuickCall = {
  workspaceId: string;
  userId: string;
  idempotencyKey?: string | null;
  acknowledgedWarnings?: readonly string[];
};

/** Creates and posts a transfer of one item inside a site. */
export async function quickMove(
  call: QuickCall & {
    itemId: string;
    siteId: string;
    fromBinId: string | null;
    toBinId: string | null;
    quantity: string;
    unitId?: string | null;
    lots?: readonly LotQuantity[];
    comment?: string | null;
  },
): Promise<DocumentRef> {
  const { result } = await withSafePosting(
    {
      workspaceId: call.workspaceId,
      userId: call.userId,
      scope: "inventory.quick_move",
      recordType: STOCK_DOCUMENT_RECORD_TYPE,
      recordId: "new",
      idempotencyKey: call.idempotencyKey,
      lock: async () => ({}),
    },
    async (_row, context) => {
      const created = await createDraftIn(context, {
        workspaceId: call.workspaceId,
        userId: call.userId,
        kind: "transfer",
        siteId: call.siteId,
        lines: [
          {
            itemId: call.itemId,
            quantity: call.quantity,
            unitId: call.unitId,
            fromBinId: call.fromBinId,
            toBinId: call.toBinId,
            lots: call.lots,
            note: call.comment,
          },
        ],
      });
      return postLocked(context, { ...call, ...created });
    },
  );
  return result;
}

const isDraft = async (workspaceId: string, documentId: string) =>
  (await findDocument(db, workspaceId, documentId))?.status === "draft";

export type QuickAdjustment = DocumentRef & {
  /** "in_approval" when a policy asks for approval first. */
  status: "posted" | "in_approval";
};

/** The one lot a "set" is about; null for an item without lots. */
async function lotToSet(
  tx: Transaction,
  workspaceId: string,
  item: StockItem,
  named: readonly LotQuantity[] | undefined,
): Promise<LotRow | null> {
  if (!isTracked(item)) return null;
  const [lot, ...others] = named ?? [];
  if (!lot || others.length > 0) {
    throw new HTTPException(400, { message: "lots: set one lot at a time" });
  }
  const number = lot.number?.trim();
  const found = lot.lotId
    ? (await loadLots(tx, workspaceId, [lot.lotId])).get(lot.lotId)
    : number
      ? (await findLotsByNumber(tx, item.id, [number])).get(
          number.toLowerCase(),
        )
      : undefined;
  if (found?.itemId !== item.id) {
    throw new HTTPException(400, {
      message: "lots: lot not found. Add a new lot instead of setting it",
    });
  }
  return found;
}

/**
 * Adds, removes or sets the quantity of one item in one place. "set" works
 * out the difference while it holds the balance, so a movement in between is
 * never lost; of a batch or serial item it sets one lot. Where a policy asks for approval, the adjustment is sent for
 * it instead of posted.
 */
export async function quickAdjust(
  call: QuickCall & {
    itemId: string;
    siteId: string;
    binId: string | null;
    mode: AdjustMode;
    quantity: string;
    unitId?: string | null;
    lots?: readonly LotQuantity[];
    reasonId?: string | null;
    note?: string | null;
  },
): Promise<QuickAdjustment> {
  const { workspaceId, userId } = call;
  const needsApproval = await approvalProblem(db, {
    workspaceId,
    kind: "adjustment",
    status: "draft",
    approvalRequestId: null,
  });
  const { result } = await withSafePosting(
    {
      workspaceId,
      userId,
      scope: "inventory.quick_adjust",
      recordType: STOCK_DOCUMENT_RECORD_TYPE,
      recordId: "new",
      idempotencyKey: call.idempotencyKey,
      lock: async () => ({}),
    },
    async (_row, context): Promise<QuickAdjustment> => {
      const { tx } = context;
      let direction: "in" | "out" = call.mode === "remove" ? "out" : "in";
      let { quantity, unitId } = call;
      let number: string | undefined;
      let lots = call.lots;
      if (call.mode === "set") {
        const item = (await loadStockItems(tx, workspaceId, [call.itemId])).get(
          call.itemId,
        );
        if (!item) {
          throw new HTTPException(400, { message: "Item not found" });
        }
        if (unitId && unitId !== item.unitId) {
          throw new HTTPException(400, {
            message: "unitId: set a quantity in the item's own unit",
          });
        }
        assertNotTooLarge(quantity);
        if (
          !fitsQuantityColumn(quantity) ||
          compareDecimal(quantity, "0") < 0
        ) {
          throw new HTTPException(400, {
            message: "quantity: a number, zero or above",
          });
        }
        assertQuantityFitsItem(quantity, item);
        assertBinAt(
          await loadBins(tx, workspaceId, call.binId ? [call.binId] : []),
          call.binId,
          call.siteId,
        );
        const lot = await lotToSet(tx, workspaceId, item, call.lots);
        // Every posting takes its number before it locks stock; the other
        // way round, "set" and "add" at once would wait for each other.
        number = await takeNextNumber(tx, {
          workspaceId,
          sequenceKey: DOCUMENT_SEQUENCE_KEYS.adjustment,
        });
        // Lots are locked before balances everywhere.
        if (lot) await lockLots(tx, workspaceId, [lot.id]);
        // A place that never held the item has no row to lock yet.
        await tx
          .insert(inventoryBalanceTable)
          .values({
            workspaceId,
            itemId: call.itemId,
            siteId: call.siteId,
            binId: call.binId,
            binKey: call.binId ?? "",
            lotId: lot?.id ?? null,
            lotKey: lot?.id ?? "",
          })
          .onConflictDoNothing();
        const [balance] = await tx
          .select({ onHand: inventoryBalanceTable.onHand })
          .from(inventoryBalanceTable)
          .where(
            and(
              eq(inventoryBalanceTable.workspaceId, workspaceId),
              eq(inventoryBalanceTable.itemId, call.itemId),
              eq(inventoryBalanceTable.siteId, call.siteId),
              eq(inventoryBalanceTable.binKey, call.binId ?? ""),
              eq(inventoryBalanceTable.lotKey, lot?.id ?? ""),
            ),
          )
          .limit(1)
          .for("update");
        const difference = addDecimal(
          quantity,
          multiplyDecimal(balance?.onHand ?? "0", "-1"),
        );
        if (compareDecimal(difference, "0") === 0) {
          throw new HTTPException(409, {
            message: "The stock is already at this quantity",
          });
        }
        direction = compareDecimal(difference, "0") > 0 ? "in" : "out";
        quantity = difference.replace(/^-/, "");
        unitId = null;
        lots = lot ? [{ lotId: lot.id, quantity }] : undefined;
      }
      const created = await createDraftIn(context, {
        workspaceId,
        userId,
        kind: "adjustment",
        siteId: call.siteId,
        number,
        lines: [
          {
            itemId: call.itemId,
            quantity,
            unitId,
            workedOut: call.mode === "set",
            direction,
            fromBinId: call.binId,
            toBinId: call.binId,
            lots,
            reasonId: call.reasonId,
            note: call.note,
          },
        ],
      });
      if (needsApproval) {
        return { ...refOf(created.document), status: "in_approval" };
      }
      const posted = await postLocked(context, { ...call, ...created });
      return { ...posted, status: "posted" };
    },
  );
  if (result.status === "in_approval") {
    // A repeat with the same key: the first try may have stopped before it
    // sent the draft, or may be sending it right now.
    if (!(await isDraft(workspaceId, result.documentId))) return result;
    try {
      await submitDocument({
        workspaceId,
        userId,
        documentId: result.documentId,
        acknowledgedWarnings: call.acknowledgedWarnings,
      });
    } catch (error) {
      if (!(await isDraft(workspaceId, result.documentId))) return result;
      // Refused (short stock, no approver): leave no stray draft behind, and
      // let the same key try again.
      await deleteDraft({
        workspaceId,
        userId,
        documentId: result.documentId,
      }).catch(() => undefined);
      if (call.idempotencyKey) {
        await db
          .delete(postingKeyTable)
          .where(
            and(
              eq(postingKeyTable.workspaceId, workspaceId),
              eq(postingKeyTable.key, call.idempotencyKey.trim()),
            ),
          );
      }
      throw error;
    }
  }
  return result;
}
