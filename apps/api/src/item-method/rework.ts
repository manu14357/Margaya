import { createId } from "@paralleldrive/cuid2";
import { and, asc, count, eq, max } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  itemMethodOperationTable,
  itemMethodReworkTable,
  type ReworkOperation,
} from "../database/schema";
import { assertInWorkspace, minutesDecimal } from "./routing";
import type { Executor, Transaction } from "./types";
import { withMethodWrite } from "./write";

// Rework routings. A correction written on the method: the operations
// that redo the work when an operation fails ("Rework: deburr again"). It is
// part of the method version, so it is written like the rest of a draft and
// a work order reads the version it copied.

export const MAX_REWORKS_PER_METHOD = 50;
export const MAX_REWORK_OPERATIONS = 20;
export const REWORK_NOT_FOUND = "Rework routing not found";

export type ReworkInput = {
  name: string;
  /** The routing operation it corrects; null: any operation. */
  operationId?: string | null;
  operations: {
    name: string;
    processId?: string | null;
    workCenterId?: string | null;
    setupMinutes?: string;
    runMinutes?: string;
    instruction?: string | null;
  }[];
};

/** Checked operations, ready to store. */
export function reworkOperations(
  input: ReworkInput["operations"],
): ReworkOperation[] {
  if (input.length === 0) {
    throw new HTTPException(400, {
      message: "operations: a rework routing has at least one operation",
    });
  }
  if (input.length > MAX_REWORK_OPERATIONS) {
    throw new HTTPException(400, {
      message: `operations: at most ${MAX_REWORK_OPERATIONS}`,
    });
  }
  return input.map((operation, index) => {
    const name = operation.name.trim();
    if (!name) {
      throw new HTTPException(400, {
        message: `operations.${index}.name: give the operation a name`,
      });
    }
    return {
      name,
      processId: operation.processId ?? null,
      workCenterId: operation.workCenterId ?? null,
      setupMinutes: minutesDecimal(
        `operations.${index}.setupMinutes`,
        operation.setupMinutes ?? "0",
        3,
      ),
      runMinutes: minutesDecimal(
        `operations.${index}.runMinutes`,
        operation.runMinutes ?? "0",
        4,
      ),
      instruction: operation.instruction?.trim() || null,
    };
  });
}

async function assertParts(
  tx: Transaction,
  methodId: string,
  workspaceId: string,
  input: { operationId?: string | null; operations: ReworkOperation[] },
) {
  if (input.operationId) {
    const [row] = await tx
      .select({ id: itemMethodOperationTable.id })
      .from(itemMethodOperationTable)
      .where(
        and(
          eq(itemMethodOperationTable.id, input.operationId),
          eq(itemMethodOperationTable.methodId, methodId),
        ),
      )
      .limit(1);
    if (!row) {
      throw new HTTPException(422, {
        message: "operationId: not an operation of this method",
      });
    }
  }
  for (const operation of input.operations) {
    await assertInWorkspace(tx, workspaceId, operation, {
      hiddenProjectIds: [],
    });
  }
}

/** The method's rework routings, in order. */
export async function listReworks(executor: Executor, methodId: string) {
  const rows = await executor
    .select({
      id: itemMethodReworkTable.id,
      name: itemMethodReworkTable.name,
      operationId: itemMethodReworkTable.operationId,
      operations: itemMethodReworkTable.operations,
    })
    .from(itemMethodReworkTable)
    .where(eq(itemMethodReworkTable.methodId, methodId))
    .orderBy(
      asc(itemMethodReworkTable.position),
      asc(itemMethodReworkTable.createdAt),
    );
  return rows;
}

export async function addRework(input: {
  methodId: string;
  actorId: string;
  rework: ReworkInput;
  acknowledgedWarnings?: string[];
}) {
  const operations = reworkOperations(input.rework.operations);
  const name = input.rework.name.trim();
  if (!name) throw new HTTPException(400, { message: "name: required" });
  return withMethodWrite(input, async (tx, { method }) => {
    await assertParts(tx, method.id, method.workspaceId, {
      operationId: input.rework.operationId,
      operations,
    });
    const [stats] = await tx
      .select({ n: count(), last: max(itemMethodReworkTable.position) })
      .from(itemMethodReworkTable)
      .where(eq(itemMethodReworkTable.methodId, method.id));
    if ((stats?.n ?? 0) >= MAX_REWORKS_PER_METHOD) {
      throw new HTTPException(422, {
        message: `A method holds at most ${MAX_REWORKS_PER_METHOD} rework routings`,
      });
    }
    const id = createId();
    await tx.insert(itemMethodReworkTable).values({
      id,
      workspaceId: method.workspaceId,
      methodId: method.id,
      operationId: input.rework.operationId ?? null,
      name,
      operations,
      position: (stats?.last ?? -1) + 1,
    });
    return { id };
  });
}

async function reworkOf(methodId: string, reworkId: string) {
  const [row] = await db
    .select({ id: itemMethodReworkTable.id })
    .from(itemMethodReworkTable)
    .where(
      and(
        eq(itemMethodReworkTable.id, reworkId),
        eq(itemMethodReworkTable.methodId, methodId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: REWORK_NOT_FOUND });
  return row;
}

export async function updateRework(input: {
  methodId: string;
  reworkId: string;
  actorId: string;
  patch: Partial<ReworkInput>;
  acknowledgedWarnings?: string[];
}) {
  await reworkOf(input.methodId, input.reworkId);
  const operations = input.patch.operations
    ? reworkOperations(input.patch.operations)
    : undefined;
  const name = input.patch.name?.trim();
  if (input.patch.name !== undefined && !name) {
    throw new HTTPException(400, { message: "name: required" });
  }
  return withMethodWrite(input, async (tx, { method }) => {
    await assertParts(tx, method.id, method.workspaceId, {
      operationId: input.patch.operationId,
      operations: operations ?? [],
    });
    await tx
      .update(itemMethodReworkTable)
      .set({
        ...(name ? { name } : {}),
        ...(input.patch.operationId !== undefined
          ? { operationId: input.patch.operationId }
          : {}),
        ...(operations ? { operations } : {}),
      })
      .where(
        and(
          eq(itemMethodReworkTable.id, input.reworkId),
          eq(itemMethodReworkTable.methodId, method.id),
        ),
      );
    return { id: input.reworkId };
  });
}

export async function deleteRework(input: {
  methodId: string;
  reworkId: string;
  actorId: string;
  acknowledgedWarnings?: string[];
}) {
  await reworkOf(input.methodId, input.reworkId);
  return withMethodWrite(input, async (tx, { method }) => {
    await tx
      .delete(itemMethodReworkTable)
      .where(
        and(
          eq(itemMethodReworkTable.id, input.reworkId),
          eq(itemMethodReworkTable.methodId, method.id),
        ),
      );
    return { id: input.reworkId };
  });
}

/** A new version of a method takes its rework routings along (copy.ts). */
export async function copyReworks(
  tx: Transaction,
  fromMethodId: string,
  toMethodId: string,
  operationIds: ReadonlyMap<string, string>,
): Promise<void> {
  const rows = await tx
    .select()
    .from(itemMethodReworkTable)
    .where(eq(itemMethodReworkTable.methodId, fromMethodId));
  if (rows.length === 0) return;
  await tx.insert(itemMethodReworkTable).values(
    rows.map(({ id: _, createdAt: __, updatedAt: ___, ...row }) => ({
      ...row,
      methodId: toMethodId,
      operationId: row.operationId
        ? (operationIds.get(row.operationId) ?? null)
        : null,
    })),
  );
}

/** The rework routings an order's operation can use (its method's). */
export async function reworksForOperation(
  executor: Executor,
  input: { methodId: string | null; methodOperationId: string | null },
) {
  if (!input.methodId) return [];
  const rows = await listReworks(executor, input.methodId);
  return rows.filter(
    (row) =>
      row.operationId === null || row.operationId === input.methodOperationId,
  );
}
