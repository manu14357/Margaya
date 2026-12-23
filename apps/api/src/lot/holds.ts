import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  type LotHoldSource,
  type LotStatus,
  lotHoldTable,
  lotTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { recordEvents } from "../record-event";
import { lockOrder, type PostingContext } from "../utils/posting";
import { publishLotsChange } from "./platform";
import { LOT_EVENTS, LOT_RECORD_TYPE } from "./types";

// The only writer of holds and of a lot's status. Locks the lots in id
// order, so it never deadlocks with a posting.
//
// - on_hold means at least one hold is open. Two holds both have to be
//   released.
// - rejected is a decision, not a hold: it stays until acceptLots, whatever
//   holds come and go meanwhile.
// - Every change writes the lot's history and publishes lot.status_changed
//   per lot whose status changed. A recall announces itself instead.
// - An NCR may be hidden from people who may read the lot, so the history
//   only says that an NCR did it. Its text stays on the hold, where
//   queries.ts shows it to those who may open the NCR.

type Who = { workspaceId: string; userId: string | null };
type LockedLot = {
  id: string;
  itemId: string;
  number: string;
  status: LotStatus;
};

export type LotStatusEvent = {
  workspaceId: string;
  userId: string | null;
  lotId: string;
  itemId: string;
  number: string;
  status: LotStatus;
  previousStatus: LotStatus;
};

const PER_QUERY = 1_000;

function* batches<T>(rows: readonly T[]): Generator<T[]> {
  for (let start = 0; start < rows.length; start += PER_QUERY) {
    yield rows.slice(start, start + PER_QUERY);
  }
}

/** Locks lots of the workspace in id order; 404 when one is not there. */
export async function lockLots(
  tx: PostingContext["tx"],
  workspaceId: string,
  lotIds: readonly string[],
): Promise<LockedLot[]> {
  const ids = lockOrder(lotIds);
  const locked: LockedLot[] = [];
  for (const batch of batches(ids)) {
    const rows = await tx
      .select({
        id: lotTable.id,
        itemId: lotTable.itemId,
        number: lotTable.number,
        status: lotTable.status,
      })
      .from(lotTable)
      .where(
        and(eq(lotTable.workspaceId, workspaceId), inArray(lotTable.id, batch)),
      )
      // "C" order is the sort of lockOrder, whatever the collation.
      .orderBy(sql`${lotTable.id} collate "C"`)
      .for("update");
    locked.push(...rows);
  }
  if (locked.length !== ids.length) {
    throw new HTTPException(404, { message: "Lot not found" });
  }
  return locked;
}

/** Writes the new status and history, and tells the rest after the commit. */
async function settle(
  { tx, afterCommit }: PostingContext,
  who: Who,
  lots: readonly LockedLot[],
  statusOf: (lot: LockedLot) => LotStatus,
  entry: { action: string; changes: Record<string, unknown> },
  announce = true,
) {
  if (lots.length === 0) return;
  const changed = lots.filter((lot) => statusOf(lot) !== lot.status);
  for (const status of new Set(changed.map(statusOf))) {
    const ids = changed.filter((lot) => statusOf(lot) === status);
    for (const batch of batches(ids)) {
      await tx
        .update(lotTable)
        .set({ status, updatedAt: new Date() })
        .where(
          inArray(
            lotTable.id,
            batch.map((lot) => lot.id),
          ),
        );
    }
  }
  await recordEvents(
    tx,
    lots.map((lot) => ({
      workspaceId: who.workspaceId,
      recordType: LOT_RECORD_TYPE,
      recordId: lot.id,
      action: entry.action,
      actorId: who.userId,
      changes: {
        ...entry.changes,
        ...(statusOf(lot) === lot.status
          ? {}
          : { status: { from: lot.status, to: statusOf(lot) } }),
      },
    })),
  );
  afterCommit(() =>
    publishLotsChange({
      workspaceId: who.workspaceId,
      lotIds: lots.map((lot) => lot.id),
    }),
  );
  if (!announce) return;
  afterCommit(async () => {
    for (const lot of changed) {
      const event: LotStatusEvent = {
        ...who,
        lotId: lot.id,
        itemId: lot.itemId,
        number: lot.number,
        status: statusOf(lot),
        previousStatus: lot.status,
      };
      await publishEvent(LOT_EVENTS.statusChanged, event);
    }
  });
}

async function lotsWithOpenHolds(
  tx: PostingContext["tx"],
  lotIds: readonly string[],
): Promise<Set<string>> {
  const held = new Set<string>();
  for (const batch of batches(lotIds)) {
    const rows = await tx
      .selectDistinct({ lotId: lotHoldTable.lotId })
      .from(lotHoldTable)
      .where(
        and(
          inArray(lotHoldTable.lotId, batch),
          isNull(lotHoldTable.releasedAt),
        ),
      );
    for (const row of rows) held.add(row.lotId);
  }
  return held;
}

/**
 * Holds lots; one already held by the same source is left as it is. A
 * rejected lot keeps its status and gets the hold as well.
 */
export async function holdLots(
  context: PostingContext,
  input: Who & {
    lotIds: readonly string[];
    source: LotHoldSource;
    sourceId?: string | null;
    reason: string;
  },
): Promise<{ held: string[] }> {
  const { tx } = context;
  const { workspaceId, userId, source, reason } = input;
  const sourceId = input.sourceId ?? null;
  const lots = await lockLots(tx, workspaceId, input.lotIds);
  const held = new Set<string>();
  for (const batch of batches(lots)) {
    const rows = await tx
      .insert(lotHoldTable)
      .values(
        batch.map((lot) => ({
          workspaceId,
          lotId: lot.id,
          source,
          sourceId,
          reason,
          createdBy: userId,
        })),
      )
      .onConflictDoNothing()
      .returning({ lotId: lotHoldTable.lotId });
    for (const row of rows) held.add(row.lotId);
  }
  await settle(
    context,
    { workspaceId, userId },
    lots.filter((lot) => held.has(lot.id)),
    (lot) => (lot.status === "available" ? "on_hold" : lot.status),
    {
      action: "held",
      changes: source === "quality" ? { source } : { source, reason },
    },
    source !== "recall",
  );
  return { held: [...held] };
}

/** Closes open holds; a lot becomes available with its last one. */
async function release(
  context: PostingContext,
  who: Who,
  holds: readonly { id: string; lotId: string; source: LotHoldSource }[],
  note: string | null,
): Promise<string[]> {
  const { tx } = context;
  if (holds.length === 0) return [];
  const lots = await lockLots(
    tx,
    who.workspaceId,
    holds.map((hold) => hold.lotId),
  );
  const released = new Set<string>();
  for (const batch of batches(holds)) {
    // Somebody may have released one while we waited for the lot.
    const rows = await tx
      .update(lotHoldTable)
      .set({
        releasedAt: new Date(),
        releasedBy: who.userId,
        releaseNote: note,
      })
      .where(
        and(
          inArray(
            lotHoldTable.id,
            batch.map((hold) => hold.id),
          ),
          isNull(lotHoldTable.releasedAt),
        ),
      )
      .returning({ lotId: lotHoldTable.lotId });
    for (const row of rows) released.add(row.lotId);
  }
  const touched = lots.filter((lot) => released.has(lot.id));
  const stillHeld = await lotsWithOpenHolds(tx, [...released]);
  const source = holds[0]?.source;
  await settle(
    context,
    who,
    touched,
    (lot) =>
      lot.status === "on_hold" && !stillHeld.has(lot.id)
        ? "available"
        : lot.status,
    { action: "hold_released", changes: { source, ...(note ? { note } : {}) } },
    source !== "recall",
  );
  return [...released];
}

/** Releases every open hold of one source (an inspection, an NCR, a recall). */
export async function releaseHoldsOf(
  context: PostingContext,
  input: Who & {
    source: Exclude<LotHoldSource, "manual">;
    sourceId: string;
    note?: string | null;
    /** Only these lots, such as one unlinked from an issue. */
    lotIds?: readonly string[];
  },
): Promise<{ released: string[] }> {
  if (input.lotIds?.length === 0) return { released: [] };
  const holds = await context.tx
    .select({
      id: lotHoldTable.id,
      lotId: lotHoldTable.lotId,
      source: lotHoldTable.source,
    })
    .from(lotHoldTable)
    .where(
      and(
        eq(lotHoldTable.workspaceId, input.workspaceId),
        eq(lotHoldTable.source, input.source),
        eq(lotHoldTable.sourceId, input.sourceId),
        isNull(lotHoldTable.releasedAt),
        input.lotIds
          ? inArray(lotHoldTable.lotId, [...input.lotIds])
          : undefined,
      ),
    );
  return {
    released: await release(
      context,
      { workspaceId: input.workspaceId, userId: input.userId },
      holds,
      input.note?.trim() || null,
    ),
  };
}

/** Releases one hold by id: what a person does on the lot's page. */
export async function releaseHold(
  context: PostingContext,
  input: Who & { lotId: string; holdId: string; note?: string | null },
): Promise<void> {
  const [hold] = await context.tx
    .select()
    .from(lotHoldTable)
    .where(
      and(
        eq(lotHoldTable.workspaceId, input.workspaceId),
        eq(lotHoldTable.lotId, input.lotId),
        eq(lotHoldTable.id, input.holdId),
      ),
    );
  if (!hold) throw new HTTPException(404, { message: "Hold not found" });
  if (hold.source === "inspection") {
    throw new HTTPException(409, {
      message: "The inspection that holds this lot decides",
    });
  }
  const released = await release(
    context,
    { workspaceId: input.workspaceId, userId: input.userId },
    [hold],
    input.note?.trim() || null,
  );
  if (released.length === 0) {
    throw new HTTPException(409, { message: "This hold was released already" });
  }
}

/**
 * Rejects lots: they can't be used or shipped until acceptLots. For a failed
 * inspection, call it before releaseHoldsOf, so the lots never look free.
 * Lots rejected already are left as they are.
 */
export async function rejectLots(
  context: PostingContext,
  input: Who & { lotIds: readonly string[] } & (
      | { reason: string }
      | { source: "quality" }
    ),
): Promise<{ rejected: string[] }> {
  const lots = (
    await lockLots(context.tx, input.workspaceId, input.lotIds)
  ).filter((lot) => lot.status !== "rejected");
  await settle(
    context,
    { workspaceId: input.workspaceId, userId: input.userId },
    lots,
    () => "rejected",
    {
      action: "rejected",
      changes:
        "source" in input ? { source: input.source } : { reason: input.reason },
    },
  );
  return { rejected: lots.map((lot) => lot.id) };
}

/** Takes a rejection back; a lot with an open hold stays on hold. */
export async function acceptLots(
  context: PostingContext,
  input: Who & { lotIds: readonly string[]; reason: string },
): Promise<{ accepted: string[] }> {
  const lots = (
    await lockLots(context.tx, input.workspaceId, input.lotIds)
  ).filter((lot) => lot.status === "rejected");
  const held = await lotsWithOpenHolds(
    context.tx,
    lots.map((lot) => lot.id),
  );
  await settle(
    context,
    { workspaceId: input.workspaceId, userId: input.userId },
    lots,
    (lot) => (held.has(lot.id) ? "on_hold" : "available"),
    { action: "accepted", changes: { reason: input.reason } },
  );
  return { accepted: lots.map((lot) => lot.id) };
}
