import { and, asc, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  customerTable,
  type ServiceReturnStatus,
  serviceReturnLineTable,
  serviceReturnTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import {
  publishServiceChange,
  publishServiceEvent,
  recordEvent,
} from "../service/platform";
import {
  SERVICE_EVENTS,
  SERVICE_RETURN_RECORD_TYPE,
  type ServiceEvent,
  type ServiceEventName,
} from "../service/types";
import {
  acknowledgementChanges,
  assertTransition,
  type PostingContext,
  type PostingProblem,
  type Transaction,
  withSafePosting,
} from "../utils/posting";
import { type ReturnAction, returnMachine } from "./status";
import { RETURN_LINE_NOT_FOUND, RETURN_NOT_FOUND } from "./types";

// Loading, locking and saving a customer return. Every change runs through
// `onReturn`: one transaction, the return's row locked first, its status read
// under that lock. Lock order: the return, its lines, the unit, then stock.

export type ReturnRow = typeof serviceReturnTable.$inferSelect;
export type ReturnLineRow = typeof serviceReturnLineTable.$inferSelect;

export type ReturnCall = {
  workspaceId: string;
  userId: string;
  returnId: string;
  idempotencyKey?: string | null;
};

export const bad = (message: string) => new HTTPException(400, { message });
export const text = (value: string | null | undefined) => value?.trim() || null;

export async function lockReturn(
  tx: Transaction,
  workspaceId: string,
  returnId: string,
): Promise<ReturnRow | undefined> {
  const [row] = await tx
    .select()
    .from(serviceReturnTable)
    .where(
      and(
        eq(serviceReturnTable.id, returnId),
        eq(serviceReturnTable.workspaceId, workspaceId),
      ),
    )
    .for("update");
  return row;
}

export function loadReturnLines(
  executor: Executor,
  returnId: string,
): Promise<ReturnLineRow[]> {
  return executor
    .select()
    .from(serviceReturnLineTable)
    .where(eq(serviceReturnLineTable.returnId, returnId))
    .orderBy(
      asc(serviceReturnLineTable.position),
      asc(serviceReturnLineTable.id),
    );
}

export async function onReturn<Result>(
  call: ReturnCall,
  scope: string,
  run: (
    row: ReturnRow,
    lines: ReturnLineRow[],
    context: PostingContext,
  ) => Promise<Result>,
): Promise<Result> {
  const { result } = await withSafePosting(
    {
      workspaceId: call.workspaceId,
      userId: call.userId,
      scope: `service.return_${scope}`,
      recordType: SERVICE_RETURN_RECORD_TYPE,
      recordId: call.returnId,
      idempotencyKey: call.idempotencyKey,
      lock: (tx) => lockReturn(tx, call.workspaceId, call.returnId),
      notFoundMessage: RETURN_NOT_FOUND,
    },
    async (row, context) =>
      run(row, await loadReturnLines(context.tx, row.id), context),
  );
  return result;
}

export function lineOf(lines: readonly ReturnLineRow[], lineId: string) {
  const line = lines.find((entry) => entry.id === lineId);
  if (!line) throw new HTTPException(404, { message: RETURN_LINE_NOT_FOUND });
  return line;
}

export async function saveLine(
  tx: Transaction,
  lineId: string,
  values: Partial<typeof serviceReturnLineTable.$inferInsert>,
) {
  await tx
    .update(serviceReturnLineTable)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(serviceReturnLineTable.id, lineId));
}

export const returnHistory = (
  tx: Transaction,
  row: Pick<ReturnRow, "id" | "workspaceId">,
  action: string,
  actorId: string | null,
  changes?: Record<string, unknown>,
) =>
  recordEvent(tx, {
    workspaceId: row.workspaceId,
    recordType: SERVICE_RETURN_RECORD_TYPE,
    recordId: row.id,
    action,
    actorId,
    ...(changes ? { changes } : {}),
  });

/** Keeps the warnings somebody accepted in the return's history. */
export async function keepAcknowledged(
  tx: Transaction,
  row: Pick<ReturnRow, "id" | "workspaceId">,
  userId: string,
  acknowledged: PostingProblem[],
) {
  if (acknowledged.length === 0) return;
  await returnHistory(
    tx,
    row,
    "warnings_acknowledged",
    userId,
    acknowledgementChanges(acknowledged),
  );
}

/** After the commit: open screens load the return again. */
export function announceReturn(
  { afterCommit }: Pick<PostingContext, "afterCommit">,
  row: Pick<ReturnRow, "id" | "workspaceId">,
) {
  afterCommit(() =>
    publishServiceChange({
      workspaceId: row.workspaceId,
      recordType: SERVICE_RETURN_RECORD_TYPE,
      recordId: row.id,
    }),
  );
}

/** After the commit: the number, status and customer, for everyone else. */
export async function tellReturn(
  { tx, afterCommit }: PostingContext,
  name: ServiceEventName,
  row: ReturnRow,
  userId: string | null,
  changes?: ServiceEvent["changes"],
) {
  const [customer] = await tx
    .select({
      id: customerTable.id,
      number: customerTable.number,
      name: customerTable.name,
    })
    .from(customerTable)
    .where(eq(customerTable.id, row.customerId));
  afterCommit(() =>
    publishServiceEvent(name, {
      workspaceId: row.workspaceId,
      userId,
      record: {
        type: SERVICE_RETURN_RECORD_TYPE,
        id: row.id,
        number: row.number,
        status: row.status,
      },
      customer: customer ?? null,
      ...(changes ? { changes } : {}),
    }),
  );
}

/** Writes a status the machine allows (409 otherwise), and says so. */
export async function moveReturn(
  context: PostingContext,
  input: {
    row: ReturnRow;
    action: ReturnAction;
    userId: string;
    values?: Partial<typeof serviceReturnTable.$inferInsert>;
    reason?: string | null;
  },
): Promise<ReturnRow> {
  const to = assertTransition(returnMachine, input.row.status, input.action);
  return saveStatus(context, { ...input, to });
}

/** As moveReturn, for the moves goods make and nobody asks for. */
export async function saveStatus(
  context: PostingContext,
  input: {
    row: ReturnRow;
    to: ServiceReturnStatus;
    userId: string;
    values?: Partial<typeof serviceReturnTable.$inferInsert>;
    reason?: string | null;
  },
): Promise<ReturnRow> {
  const { tx } = context;
  const { row, to, userId, reason } = input;
  const [next] = await tx
    .update(serviceReturnTable)
    .set({
      ...input.values,
      status: to,
      updatedBy: userId,
      updatedAt: new Date(),
    })
    .where(eq(serviceReturnTable.id, row.id))
    .returning();
  if (!next) throw new HTTPException(404, { message: RETURN_NOT_FOUND });
  if (to !== row.status) {
    await returnHistory(tx, row, "status_changed", userId, {
      status: { from: row.status, to },
      ...(reason ? { reason } : {}),
    });
    await tellReturn(
      context,
      SERVICE_EVENTS.returnStatusChanged,
      next,
      userId,
      {
        status: { old: row.status, new: to },
      },
    );
  }
  announceReturn(context, next);
  return next;
}
