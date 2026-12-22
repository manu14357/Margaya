import { and, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  lotHoldTable,
  lotTable,
  qualityIssueLineTable,
  qualityIssueTable,
  recordEventTable,
} from "../database/schema";
import { acceptLots, holdLots, rejectLots, releaseHoldsOf } from "../lot/holds";
import { isLotsAppOn } from "../lot/platform";
import { lotAmounts } from "../lot/queries";
import { LOT_RECORD_TYPE } from "../lot/types";
import type { PostingContext } from "../utils/posting";
import type { Disposition } from "./types";

// The lots an NCR names. While nothing is decided about the material its lot
// is on hold; the decision releases it or rejects it.
//
// - Rework and repair keep the hold until a person marks the work done
//   (rework_done_at); use as is and concession release it.
// - Holding needs lot:hold. Without it the NCR only suggests the hold, and
//   somebody with the right applies it (holdSuggestedLots).
// - The lot follows the latest decision: a rejection this NCR made is taken
//   back when the decision changes, unless another NCR still rejects the
//   whole lot or someone else rejected it. A line carried out for less than
//   its quantity still speaks for the rest. Releasing the NCR's own hold
//   never frees a lot another hold still holds (holds.ts counts them).

type NamesLot = {
  lotId?: string | null;
  itemId?: string | null;
  lotOrSerial?: string | null;
};

/** Lines as written, with the number and the item of the lot they name. */
export async function fillLots<Line extends NamesLot>(
  workspaceId: string,
  lines: readonly Line[],
): Promise<Line[]> {
  const ids = lines.flatMap((line) => line.lotId ?? []);
  if (ids.length === 0) return [...lines];
  const lots = await db
    .select({
      id: lotTable.id,
      itemId: lotTable.itemId,
      number: lotTable.number,
    })
    .from(lotTable)
    .where(
      and(eq(lotTable.workspaceId, workspaceId), inArray(lotTable.id, ids)),
    );
  const byId = new Map(lots.map((lot) => [lot.id, lot]));
  return lines.map((line) => {
    if (!line.lotId) return line;
    const lot = byId.get(line.lotId);
    if (!lot) throw new HTTPException(404, { message: "Lot not found" });
    if (line.itemId && line.itemId !== lot.itemId) {
      throw new HTTPException(400, {
        message: "This lot belongs to another item",
      });
    }
    return { ...line, itemId: lot.itemId, lotOrSerial: lot.number };
  });
}

const REJECTS = new Set<Disposition>([
  "scrap",
  "return_to_supplier",
  "return_to_customer",
]);

/** Dispositions whose work happens on the material while it waits. */
export const REWORKS = new Set<Disposition>(["rework", "repair"]);

/** A line whose material still waits: undecided, or rework not done. */
export const stillWaits = (line: {
  disposition: Disposition;
  reworkDoneAt?: Date | null;
}) =>
  line.disposition === "pending" ||
  (REWORKS.has(line.disposition) && !line.reworkDoneAt);

/**
 * After a line changed: holds, releases or rejects its lots, as the lines of
 * the NCR now say. A decision against a part of a batch leaves the batch on
 * hold, until somebody splits or scraps that part and releases the rest.
 */
export async function settleIssueLots(
  context: PostingContext,
  input: {
    issue: { id: string; workspaceId: string; number: string };
    userId: string | null;
    /** The lots the changed line names, now and before. */
    lotIds: readonly (string | null | undefined)[];
    /** lot:hold. Without it a hold is only suggested. Default: may. */
    mayHold?: boolean;
  },
): Promise<void> {
  const { tx } = context;
  const { issue, userId } = input;
  const lotIds = [
    ...new Set(input.lotIds.filter((id): id is string => Boolean(id))),
  ];
  if (lotIds.length === 0 || !(await isLotsAppOn(issue.workspaceId))) return;
  const who = { workspaceId: issue.workspaceId, userId };
  const lines = await tx
    .select({
      lotId: qualityIssueLineTable.lotId,
      description: qualityIssueLineTable.description,
      quantity: qualityIssueLineTable.quantity,
      disposition: qualityIssueLineTable.disposition,
      reworkDoneAt: qualityIssueLineTable.reworkDoneAt,
      stepStatus: inventoryDocumentTable.status,
      stepQuantity: sql<string>`(
        select coalesce(sum(${inventoryDocumentLineTable.quantity}), 0)::text
        from ${inventoryDocumentLineTable}
        where ${inventoryDocumentLineTable.documentId} = ${qualityIssueLineTable.stockDocumentId}
      )`,
    })
    .from(qualityIssueLineTable)
    .leftJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, qualityIssueLineTable.stockDocumentId),
    )
    .where(
      and(
        eq(qualityIssueLineTable.issueId, issue.id),
        inArray(qualityIssueLineTable.lotId, lotIds),
      ),
    );
  const held = new Set(
    (
      await tx
        .select({ lotId: lotHoldTable.lotId })
        .from(lotHoldTable)
        .where(
          and(
            eq(lotHoldTable.source, "quality"),
            eq(lotHoldTable.sourceId, issue.id),
            inArray(lotHoldTable.lotId, lotIds),
            isNull(lotHoldTable.releasedAt),
          ),
        )
    ).map((row) => row.lotId),
  );
  const amounts = await lotAmounts(tx, lotIds);
  const ours = await rejectedByQuality(tx, issue.workspaceId, lotIds);
  const elsewhere = await rejectedElsewhere(tx, issue, lotIds);
  for (const lotId of [...lotIds].sort()) {
    const onHand = Number(amounts.get(lotId)?.onHand ?? "0");
    // A line carried out (its scrap or shipment posted) speaks only for what
    // it left behind; a line without a quantity is about the whole lot.
    const own = lines.flatMap((line) => {
      if (line.lotId !== lotId) return [];
      if (line.stepStatus !== "posted") return [line];
      const quantity =
        line.quantity === null
          ? null
          : roundQuantity(line.quantity - Number(line.stepQuantity));
      return onHand > 0 && (quantity === null || quantity > 0)
        ? [{ ...line, quantity }]
        : [];
    });
    const refused = own.find((line) => REJECTS.has(line.disposition));
    const whole =
      refused && (refused.quantity === null || refused.quantity >= onHand);
    const pending = own.find(stillWaits);
    const reason = (pending ?? refused)?.description ?? issue.number;
    if (whole) {
      await rejectLots(context, {
        ...who,
        lotIds: [lotId],
        source: "quality",
      });
    } else if (
      ours.has(lotId) &&
      !elsewhere.has(lotId) &&
      // Nothing left to accept once the rejected material is gone.
      onHand > 0
    ) {
      // The decision changed: the rejection an NCR made goes with it.
      await acceptLots(context, {
        ...who,
        lotIds: [lotId],
        reason: issue.number,
      });
    }
    const holds = pending || (refused && !whole);
    if (holds && !held.has(lotId) && input.mayHold !== false) {
      await holdLots(context, {
        ...who,
        lotIds: [lotId],
        source: "quality",
        sourceId: issue.id,
        reason,
      });
    } else if (!holds && held.has(lotId)) {
      await releaseHoldsOf(context, {
        ...who,
        source: "quality",
        sourceId: issue.id,
        lotIds: [lotId],
      });
    }
  }
}

/** Six decimals, as stock quantities, so parts add up exactly. */
const roundQuantity = (value: number) => Math.round(value * 1e6) / 1e6;

/**
 * What keeps a lot back: this NCR (its hold, or a rejection that is its
 * alone), or a rejection by a person, a check or another NCR.
 */
export async function keptBackBy(
  tx: PostingContext["tx"],
  issue: { id: string; workspaceId: string },
  lotId: string,
): Promise<{ byIssue: boolean; rejected: boolean; rejectedByOthers: boolean }> {
  const [lot] = await tx
    .select({ status: lotTable.status })
    .from(lotTable)
    .where(eq(lotTable.id, lotId));
  const [hold] = await tx
    .select({ id: lotHoldTable.id })
    .from(lotHoldTable)
    .where(
      and(
        eq(lotHoldTable.source, "quality"),
        eq(lotHoldTable.sourceId, issue.id),
        eq(lotHoldTable.lotId, lotId),
        isNull(lotHoldTable.releasedAt),
      ),
    )
    .limit(1);
  const rejected = lot?.status === "rejected";
  const ours =
    rejected &&
    (await rejectedByQuality(tx, issue.workspaceId, [lotId])).has(lotId) &&
    !(await rejectedElsewhere(tx, issue, [lotId])).has(lotId);
  return {
    byIssue: Boolean(hold) || ours,
    rejected,
    rejectedByOthers: rejected && !ours,
  };
}

/** Rejected lots whose last rejection an NCR made, not a person or a check. */
async function rejectedByQuality(
  tx: PostingContext["tx"],
  workspaceId: string,
  lotIds: readonly string[],
): Promise<Set<string>> {
  const rejected = await tx
    .select({ id: lotTable.id })
    .from(lotTable)
    .where(
      and(inArray(lotTable.id, [...lotIds]), eq(lotTable.status, "rejected")),
    );
  const ours = new Set<string>();
  for (const { id } of rejected) {
    const [last] = await tx
      .select({ changes: recordEventTable.changes })
      .from(recordEventTable)
      .where(
        and(
          eq(recordEventTable.workspaceId, workspaceId),
          eq(recordEventTable.recordType, LOT_RECORD_TYPE),
          eq(recordEventTable.recordId, id),
          eq(recordEventTable.action, "rejected"),
        ),
      )
      .orderBy(desc(recordEventTable.createdAt))
      .limit(1);
    if (last?.changes.source === "quality") ours.add(id);
  }
  return ours;
}

/** Lots another open NCR rejects as a whole. */
async function rejectedElsewhere(
  tx: PostingContext["tx"],
  issue: { id: string; workspaceId: string },
  lotIds: readonly string[],
): Promise<Set<string>> {
  const rows = await tx
    .select({
      lotId: qualityIssueLineTable.lotId,
      quantity: qualityIssueLineTable.quantity,
    })
    .from(qualityIssueLineTable)
    .innerJoin(
      qualityIssueTable,
      eq(qualityIssueTable.id, qualityIssueLineTable.issueId),
    )
    .where(
      and(
        eq(qualityIssueLineTable.workspaceId, issue.workspaceId),
        ne(qualityIssueLineTable.issueId, issue.id),
        inArray(qualityIssueLineTable.lotId, [...lotIds]),
        inArray(qualityIssueLineTable.disposition, [...REJECTS]),
      ),
    );
  if (rows.length === 0) return new Set();
  const amounts = await lotAmounts(
    tx,
    rows.flatMap((row) => row.lotId ?? []),
  );
  return new Set(
    rows
      .filter(
        (row) =>
          row.quantity === null ||
          row.quantity >= Number(amounts.get(row.lotId ?? "")?.onHand ?? "0"),
      )
      .flatMap((row) => row.lotId ?? []),
  );
}

/**
 * The lines whose lot the NCR would hold but nobody has: written by someone
 * without lot:hold. Only for an NCR still open, with the Lots app on.
 */
export async function suggestedHoldLines(
  reader: Pick<PostingContext["tx"], "select">,
  issue: { id: string; workspaceId: string; closedAt: Date | null },
  lines: readonly {
    id: string;
    lotId: string | null;
    disposition: Disposition;
    quantity: number | null;
    reworkDoneAt?: Date | null;
  }[],
): Promise<Set<string>> {
  const named = lines.filter((line) => line.lotId);
  if (named.length === 0 || issue.closedAt) return new Set();
  if (!(await isLotsAppOn(issue.workspaceId))) return new Set();
  const lotIds = [...new Set(named.flatMap((line) => line.lotId ?? []))];
  const [held, lots] = await Promise.all([
    reader
      .select({ lotId: lotHoldTable.lotId })
      .from(lotHoldTable)
      .where(
        and(
          eq(lotHoldTable.source, "quality"),
          eq(lotHoldTable.sourceId, issue.id),
          inArray(lotHoldTable.lotId, lotIds),
          isNull(lotHoldTable.releasedAt),
        ),
      ),
    reader
      .select({ id: lotTable.id, status: lotTable.status })
      .from(lotTable)
      .where(inArray(lotTable.id, lotIds)),
  ]);
  const heldIds = new Set(held.map((row) => row.lotId));
  const rejected = new Set(
    lots.filter((lot) => lot.status === "rejected").map((lot) => lot.id),
  );
  const out = new Set<string>();
  for (const lotId of lotIds) {
    if (heldIds.has(lotId) || rejected.has(lotId)) continue;
    const own = named.filter((line) => line.lotId === lotId);
    const holds = own.some(
      (line) => stillWaits(line) || REJECTS.has(line.disposition),
    );
    if (holds) for (const line of own) out.add(line.id);
  }
  return out;
}

/** Applies the holds the NCR suggests. The route checked lot:hold. */
export async function holdSuggestedLots(
  context: PostingContext,
  input: {
    issue: { id: string; workspaceId: string; number: string };
    userId: string;
  },
): Promise<void> {
  const lines = await context.tx
    .select({ lotId: qualityIssueLineTable.lotId })
    .from(qualityIssueLineTable)
    .where(
      and(
        eq(qualityIssueLineTable.issueId, input.issue.id),
        or(
          eq(qualityIssueLineTable.disposition, "pending"),
          inArray(qualityIssueLineTable.disposition, [...REJECTS]),
          and(
            inArray(qualityIssueLineTable.disposition, [...REWORKS]),
            isNull(qualityIssueLineTable.reworkDoneAt),
          ),
        ),
      ),
    );
  await settleIssueLots(context, {
    ...input,
    lotIds: lines.map((line) => line.lotId),
    mayHold: true,
  });
}
