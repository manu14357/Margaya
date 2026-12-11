import { and, eq, inArray, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  lotHoldTable,
  lotTable,
  qualityIssueLineTable,
} from "../database/schema";
import { holdLots, rejectLots, releaseHoldsOf } from "../lot/holds";
import { isLotsAppOn } from "../lot/platform";
import { lotAmounts } from "../lot/queries";
import type { PostingContext } from "../utils/posting";
import type { Disposition } from "./types";

// The lots an NCR names. While nothing is decided about the material its lot
// is on hold; the decision releases it or rejects it. This goes for whoever
// may write the NCR: it is the NCR that holds the lot, not the person.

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

/**
 * After a line changed: holds, releases or rejects its lots, as the lines of
 * the NCR now say. A decision against a part of a batch leaves the batch on
 * hold, until somebody splits or scraps that part and releases the rest.
 */
export async function settleIssueLots(
  context: PostingContext,
  input: {
    issue: { id: string; workspaceId: string; number: string };
    userId: string;
    /** The lots the changed line names, now and before. */
    lotIds: readonly (string | null | undefined)[];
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
    })
    .from(qualityIssueLineTable)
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
  for (const lotId of [...lotIds].sort()) {
    const own = lines.filter((line) => line.lotId === lotId);
    const refused = own.find((line) => REJECTS.has(line.disposition));
    const whole =
      refused &&
      (refused.quantity === null ||
        refused.quantity >= Number(amounts.get(lotId)?.onHand ?? "0"));
    const pending = own.find((line) => line.disposition === "pending");
    const reason = (pending ?? refused)?.description ?? issue.number;
    if (whole) {
      await rejectLots(context, {
        ...who,
        lotIds: [lotId],
        source: "quality",
      });
    }
    const holds = pending || (refused && !whole);
    if (holds && !held.has(lotId)) {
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
