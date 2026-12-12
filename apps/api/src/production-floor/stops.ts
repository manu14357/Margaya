import { and, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  productionReasonTable,
  workCenterTable,
  workOrderOperationTable,
  workOrderStopTable,
} from "../database/schema";
import type { PostingContext, Transaction } from "../utils/posting";
import { lockOperation } from "../work-order/service";
import { namesOf } from "./detail";
import { announce } from "./notes";

// Why work at an operation stopped. Pressing Stop is never refused and never
// waits: the stop is written down at once, and whoever stopped says why in
// the same call or a moment later. One stop of an operation is open at a
// time; starting again, or finishing, ends it.
//
// Not a stop: finishing, the end of a shift, and a timer that ends because
// its person starts other work.

export type StopReason = { reasonId?: string | null; note?: string | null };

const stops = workOrderStopTable;
const MAX_STOPS = 200;
const STOP_NOT_FOUND = "Stop not found";

/** The reason as it is called now; 400 for one that can't be chosen. */
async function reasonName(
  tx: Transaction,
  workspaceId: string,
  reasonId: string | null | undefined,
): Promise<string | null> {
  if (!reasonId) return null;
  const [reason] = await tx
    .select({ name: productionReasonTable.name })
    .from(productionReasonTable)
    .where(
      and(
        eq(productionReasonTable.id, reasonId),
        eq(productionReasonTable.workspaceId, workspaceId),
        eq(productionReasonTable.kind, "stop"),
        eq(productionReasonTable.active, true),
      ),
    )
    .limit(1);
  if (!reason) {
    throw new HTTPException(400, { message: "Choose a reason from the list" });
  }
  return reason.name;
}

/** Why an order was paused, in words, for its history. */
export async function stopReasonText(
  tx: Transaction,
  workspaceId: string,
  reason: StopReason,
): Promise<string | null> {
  const name = await reasonName(tx, workspaceId, reason.reasonId);
  return [name, reason.note?.trim()].filter(Boolean).join(": ") || null;
}

/** Operations that just came to a stop. The caller holds their orders. */
export async function recordStops(
  { tx }: PostingContext,
  input: {
    operations: readonly {
      id: string;
      workspaceId: string;
      workCenterId: string | null;
    }[];
    userId: string | null;
    at: Date;
    reason: StopReason;
  },
): Promise<void> {
  const [first] = input.operations;
  if (!first) return;
  const name = await reasonName(tx, first.workspaceId, input.reason.reasonId);
  await tx
    .insert(stops)
    .values(
      input.operations.map((operation) => ({
        workspaceId: operation.workspaceId,
        operationId: operation.id,
        workCenterId: operation.workCenterId,
        userId: input.userId,
        reasonId: name ? input.reason.reasonId : null,
        reasonName: name,
        note: input.reason.note?.trim() || null,
        stoppedAt: input.at,
      })),
    )
    // It stood still already: that stop goes on.
    .onConflictDoNothing();
}

/** Work goes on, or is over: the open stop of each operation ends. */
export async function endStops(
  tx: Transaction,
  operationIds: readonly string[],
  at: Date,
): Promise<void> {
  if (operationIds.length === 0) return;
  await tx
    .update(stops)
    .set({
      resumedAt: sql`greatest(${stops.stoppedAt}, ${at.toISOString()}::timestamptz)`,
      updatedAt: new Date(),
    })
    .where(
      and(
        inArray(stops.operationId, [...operationIds]),
        isNull(stops.resumedAt),
      ),
    );
}

/**
 * Says why work stopped, or says it better: the newest stop the caller may
 * speak for, or the one named. An answer that waited offline is about the
 * stop before it. Null when nothing is stopped there.
 */
export async function explainStop(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string;
    operationId: string;
    stopId?: string;
    reason: StopReason;
    /** work_order:update: someone else's stop as well. */
    mayExplainOthers: boolean;
    at?: Date;
  },
): Promise<{ id: string } | null> {
  const { tx } = context;
  const place = await lockOperation(
    context,
    input.workspaceId,
    input.operationId,
  );
  const note = input.reason.note?.trim() || null;
  if (!input.reason.reasonId && !note) {
    throw new HTTPException(400, {
      message: "Choose a reason or write a note",
    });
  }
  const name = await reasonName(tx, input.workspaceId, input.reason.reasonId);
  const [stop] = await tx
    .select({ id: stops.id, userId: stops.userId })
    .from(stops)
    .where(
      and(
        eq(stops.operationId, input.operationId),
        input.stopId
          ? eq(stops.id, input.stopId)
          : and(
              input.mayExplainOthers
                ? undefined
                : eq(stops.userId, input.userId),
              input.at ? lte(stops.stoppedAt, input.at) : undefined,
            ),
      ),
    )
    .orderBy(desc(stops.stoppedAt), desc(stops.id))
    .limit(1);
  if (!stop) {
    if (input.stopId) {
      throw new HTTPException(404, { message: STOP_NOT_FOUND });
    }
    return null;
  }
  if (stop.userId !== input.userId && !input.mayExplainOthers) {
    throw new HTTPException(403, {
      message: "Only the person who stopped the work can say why",
    });
  }
  await tx
    .update(stops)
    .set({
      reasonId: name ? input.reason.reasonId : null,
      reasonName: name,
      note,
      updatedAt: new Date(),
    })
    .where(eq(stops.id, stop.id));
  announce(context, place, input.userId);
  return { id: stop.id };
}

type Reader = { userId: string; mayExplainOthers: boolean };

async function stopRows(
  where: ReturnType<typeof eq> | undefined,
  reader: Reader,
  limit: number,
) {
  const rows = await db
    .select({
      id: stops.id,
      operation: {
        id: workOrderOperationTable.id,
        name: workOrderOperationTable.name,
      },
      workCenter: { id: workCenterTable.id, name: workCenterTable.name },
      userId: stops.userId,
      reasonId: stops.reasonId,
      reason: stops.reasonName,
      note: stops.note,
      stoppedAt: stops.stoppedAt,
      resumedAt: stops.resumedAt,
    })
    .from(stops)
    .innerJoin(
      workOrderOperationTable,
      eq(workOrderOperationTable.id, stops.operationId),
    )
    .leftJoin(workCenterTable, eq(workCenterTable.id, stops.workCenterId))
    .where(where)
    .orderBy(desc(stops.stoppedAt), desc(stops.id))
    .limit(limit);
  const person = await namesOf(rows.map(({ userId }) => userId));
  return rows.map(({ userId, ...row }) => ({
    ...row,
    stoppedBy: person(userId),
    canExplain: reader.mayExplainOthers || userId === reader.userId,
  }));
}

/** The stop an operation is in now, if any. */
export async function openStop(operationId: string, reader: Reader) {
  const [stop] = await stopRows(
    and(eq(stops.operationId, operationId), isNull(stops.resumedAt)),
    reader,
    1,
  );
  return stop ?? null;
}

/** The stops of an order, the newest first. */
export async function orderStops(
  workspaceId: string,
  orderId: string,
  reader: Reader,
) {
  const rows = await stopRows(
    and(
      eq(stops.workspaceId, workspaceId),
      eq(workOrderOperationTable.workOrderId, orderId),
    ),
    reader,
    MAX_STOPS + 1,
  );
  return { stops: rows.slice(0, MAX_STOPS), more: rows.length > MAX_STOPS };
}
