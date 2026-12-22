import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { inspectionLotTable, lotHoldTable, lotTable } from "../database/schema";
import { holdLots, rejectLots, releaseHoldsOf } from "../lot/holds";
import type { PostingContext } from "../utils/posting";

// Finished goods wait for their final inspection. While a work order's final
// lot is open, the batches and serials it made are on an inspection hold
// (source "inspection", the inspection lot's id), so they can't be shipped
// or used; accepting releases them, rejecting rejects them. Goods received
// later follow the lot as it stands. Untracked output has no batch to hold:
// the work order shows its lot instead.

type FinalLot = Pick<
  typeof inspectionLotTable.$inferSelect,
  "id" | "workspaceId" | "number" | "source" | "status" | "workOrderId"
>;

const OPEN = ["pending", "in_progress", "in_review"] as const;
const isOpen = (status: string) => (OPEN as readonly string[]).includes(status);
const holdReason = (lot: FinalLot) =>
  `Waiting for final inspection, ${lot.number}`;
const rejectReason = (lot: FinalLot) =>
  `Rejected in final inspection, ${lot.number}`;

/** When a final lot opens: holds every batch or serial of its order. */
export async function holdFinalOutput(
  context: PostingContext,
  lot: FinalLot,
  userId: string | null,
): Promise<void> {
  if (lot.source !== "final" || !lot.workOrderId || !isOpen(lot.status)) {
    return;
  }
  const made = await context.tx
    .select({ id: lotTable.id })
    .from(lotTable)
    .where(
      and(
        eq(lotTable.workspaceId, lot.workspaceId),
        eq(lotTable.workOrderId, lot.workOrderId),
      ),
    );
  if (made.length === 0) return;
  await holdLots(context, {
    workspaceId: lot.workspaceId,
    userId,
    lotIds: made.map((row) => row.id),
    source: "inspection",
    sourceId: lot.id,
    reason: holdReason(lot),
  });
}

/** After a final decision: accepted frees the goods, rejected rejects them. */
export async function settleFinalOutput(
  context: PostingContext,
  lotId: string,
): Promise<void> {
  const [lot] = await context.tx
    .select()
    .from(inspectionLotTable)
    .where(eq(inspectionLotTable.id, lotId))
    .limit(1);
  if (!lot || lot.source !== "final") return;
  if (lot.status !== "accepted" && lot.status !== "rejected") return;
  const userId = lot.reviewedBy ?? lot.decidedBy;
  const held = await context.tx
    .select({ lotId: lotHoldTable.lotId })
    .from(lotHoldTable)
    .where(
      and(
        eq(lotHoldTable.source, "inspection"),
        eq(lotHoldTable.sourceId, lot.id),
        isNull(lotHoldTable.releasedAt),
      ),
    );
  if (held.length === 0) return;
  const who = { workspaceId: lot.workspaceId, userId };
  if (lot.status === "rejected") {
    // Rejected before the hold goes, so the goods never look free.
    await rejectLots(context, {
      ...who,
      lotIds: held.map((row) => row.lotId),
      reason: rejectReason(lot),
    });
  }
  await releaseHoldsOf(context, {
    ...who,
    source: "inspection",
    sourceId: lot.id,
    note: lot.number,
  });
}

/** A cancelled final lot (its order was cancelled) holds nothing any more. */
export async function releaseFinalOutput(
  context: PostingContext,
  lot: FinalLot,
  userId: string | null,
): Promise<void> {
  if (lot.source !== "final") return;
  await releaseHoldsOf(context, {
    workspaceId: lot.workspaceId,
    userId,
    source: "inspection",
    sourceId: lot.id,
    note: lot.number,
  });
}

/**
 * Finished goods received while their order's final lot is open are held
 * with it; after a rejection they are rejected too. Runs in the posting.
 */
export async function holdReceivedOutput(
  context: PostingContext,
  input: {
    workspaceId: string;
    workOrderId: string;
    lotIds: readonly string[];
    userId: string | null;
  },
): Promise<void> {
  if (input.lotIds.length === 0) return;
  const [lot] = await context.tx
    .select()
    .from(inspectionLotTable)
    .where(
      and(
        eq(inspectionLotTable.workspaceId, input.workspaceId),
        eq(inspectionLotTable.workOrderId, input.workOrderId),
        eq(inspectionLotTable.source, "final"),
        inArray(inspectionLotTable.status, [...OPEN, "rejected"]),
      ),
    )
    .orderBy(desc(inspectionLotTable.createdAt))
    .limit(1);
  if (!lot) return;
  const who = { workspaceId: input.workspaceId, userId: input.userId };
  if (lot.status === "rejected") {
    await rejectLots(context, {
      ...who,
      lotIds: input.lotIds,
      reason: rejectReason(lot),
    });
    return;
  }
  await holdLots(context, {
    ...who,
    lotIds: input.lotIds,
    source: "inspection",
    sourceId: lot.id,
    reason: holdReason(lot),
  });
}
