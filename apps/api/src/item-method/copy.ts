import { createId } from "@paralleldrive/cuid2";
import { asc, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  changeRequestTable,
  itemMethodLineTable,
  itemMethodOperationTable,
  itemMethodTable,
  itemOperationParameterTable,
  itemOperationStepTable,
  itemOperationToolTable,
  itemTable,
} from "../database/schema";
import { recordEvent } from "../record-event";
import { type ActivationResult, activateMethod } from "./activate";
import {
  activeMethodIds,
  refreshLines,
  unreleasedComponents,
} from "./component-change";
import { assertNoCycle } from "./cycle";
import { methodLocked } from "./errors";
import { resolveLineType } from "./line-type";
import { lockBomStructure, lockItemMethods, type MethodRow } from "./lock";
import { copyReworks } from "./rework";
import {
  ITEM_NOT_FOUND,
  ITEM_RECORD_TYPE,
  METHOD_NOT_FOUND,
  type Transaction,
} from "./types";

// "Get method": copies a whole version (BOM lines, operations and their
// steps, tools and parameters) into a new version of `toItemId`, in the
// caller's transaction. A failed copy leaves nothing behind. "active" runs
// the one activation function afterwards, so parent lines are repointed on
// this path too.

export type CopyMethodInput = {
  fromMethodId: string;
  toItemId: string;
  status: "draft" | "active";
  /** The change request that will own the new draft. */
  changeId?: string | null;
  actorId?: string | null;
  note?: string | null;
};

export type CopyMethodResult = {
  method: MethodRow;
  activation: ActivationResult | null;
};

/** The next free version number of an item: one above the highest. */
export function nextVersion(versions: readonly { version: number }[]) {
  return versions.reduce((max, row) => Math.max(max, row.version), 0) + 1;
}

export async function copyMethod(
  tx: Transaction,
  input: CopyMethodInput,
): Promise<CopyMethodResult> {
  const [source] = await tx
    .select()
    .from(itemMethodTable)
    .where(eq(itemMethodTable.id, input.fromMethodId))
    .limit(1);
  if (!source) throw new HTTPException(404, { message: METHOD_NOT_FOUND });
  const [target] = await tx
    .select({ id: itemTable.id, workspaceId: itemTable.workspaceId })
    .from(itemTable)
    .where(eq(itemTable.id, input.toItemId))
    .limit(1);
  // Never across workspaces: another workspace's item reads as unknown.
  if (!target || target.workspaceId !== source.workspaceId) {
    throw new HTTPException(404, { message: ITEM_NOT_FOUND });
  }
  const changeId = input.changeId ?? null;
  if (changeId) {
    if (input.status === "active") {
      throw new HTTPException(422, {
        message:
          "A draft owned by a change request is activated by its release.",
      });
    }
    const [change] = await tx
      .select({
        stage: changeRequestTable.stage,
        workspaceId: changeRequestTable.workspaceId,
      })
      .from(changeRequestTable)
      .where(eq(changeRequestTable.id, changeId))
      .for("share");
    if (!change || change.workspaceId !== source.workspaceId) {
      throw new HTTPException(404, { message: "Change request not found" });
    }
    if (change.stage !== "draft") throw methodLocked("change_frozen");
  }

  await lockBomStructure(tx, source.workspaceId);
  // Parts a change request has not released yet stay inside that change.
  const foreign = (await unreleasedComponents(tx, source.id)).find(
    (component) => component.changeId !== changeId,
  );
  if (foreign) {
    throw new HTTPException(422, {
      message: `${foreign.number} in this method is new in a change request that is not released yet.`,
    });
  }
  const versions = await lockItemMethods(tx, [source.itemId, target.id]);
  const targetVersions = versions.filter((row) => row.itemId === target.id);

  const [sourceLines, sourceOperations] = await Promise.all([
    tx
      .select()
      .from(itemMethodLineTable)
      .where(eq(itemMethodLineTable.methodId, source.id))
      .orderBy(asc(itemMethodLineTable.position), asc(itemMethodLineTable.id)),
    tx
      .select()
      .from(itemMethodOperationTable)
      .where(eq(itemMethodOperationTable.methodId, source.id))
      .orderBy(
        asc(itemMethodOperationTable.position),
        asc(itemMethodOperationTable.id),
      ),
  ]);
  if (target.id !== source.itemId) {
    await assertNoCycle(
      tx,
      target.id,
      sourceLines.map((line) => line.componentItemId),
    );
  }

  const [method] = await tx
    .insert(itemMethodTable)
    .values({
      workspaceId: source.workspaceId,
      itemId: target.id,
      version: nextVersion(targetVersions),
      status: "draft",
      changeId,
      note: input.note ?? source.note,
      createdBy: input.actorId ?? null,
    })
    .returning();
  if (!method) throw new HTTPException(500, { message: "Copy failed" });

  const operationIds = new Map<string, string>();
  if (sourceOperations.length > 0) {
    const rows = sourceOperations.map(({ id, createdAt, updatedAt, ...op }) => {
      const newId = createId();
      operationIds.set(id, newId);
      // `op` keeps its lineage: plans and document links follow by it.
      return { ...op, id: newId, methodId: method.id };
    });
    await tx.insert(itemMethodOperationTable).values(rows);
    const oldIds = [...operationIds.keys()];
    const [steps, tools, parameters] = await Promise.all([
      tx
        .select()
        .from(itemOperationStepTable)
        .where(inArray(itemOperationStepTable.operationId, oldIds)),
      tx
        .select()
        .from(itemOperationToolTable)
        .where(inArray(itemOperationToolTable.operationId, oldIds)),
      tx
        .select()
        .from(itemOperationParameterTable)
        .where(inArray(itemOperationParameterTable.operationId, oldIds)),
    ]);
    const remap = (operationId: string) =>
      operationIds.get(operationId) ?? operationId;
    if (steps.length > 0) {
      await tx.insert(itemOperationStepTable).values(
        steps.map(({ id, createdAt, updatedAt, ...step }) => ({
          ...step,
          operationId: remap(step.operationId),
        })),
      );
    }
    if (tools.length > 0) {
      await tx.insert(itemOperationToolTable).values(
        tools.map(({ id, createdAt, ...tool }) => ({
          ...tool,
          operationId: remap(tool.operationId),
        })),
      );
    }
    if (parameters.length > 0) {
      await tx.insert(itemOperationParameterTable).values(
        parameters.map(({ id, createdAt, updatedAt, ...parameter }) => ({
          ...parameter,
          operationId: remap(parameter.operationId),
        })),
      );
    }
  }
  if (sourceLines.length > 0) {
    // The component may have gone from bought to made since the source was
    // written; the copy starts from how it is supplied now.
    const supplies = new Map(
      (
        await tx
          .select({ id: itemTable.id, supply: itemTable.supply })
          .from(itemTable)
          .where(
            inArray(itemTable.id, [
              ...new Set(sourceLines.map((line) => line.componentItemId)),
            ]),
          )
      ).map((row) => [row.id, row.supply]),
    );
    const active = await activeMethodIds(
      tx,
      sourceLines.map((line) => line.componentItemId),
    );
    await tx.insert(itemMethodLineTable).values(
      sourceLines.map(({ id, createdAt, updatedAt, ...line }) => {
        const lineType = resolveLineType(
          supplies.get(line.componentItemId) ?? "buy",
          line.lineType,
        );
        return {
          ...line,
          methodId: method.id,
          parentItemId: target.id,
          ...(lineType === line.lineType
            ? {}
            : {
                lineType,
                componentMethodId:
                  lineType === "sub_assembly" || lineType === "kit"
                    ? (active.get(line.componentItemId) ?? null)
                    : null,
              }),
          operationId: line.operationId
            ? (operationIds.get(line.operationId) ?? null)
            : null,
        };
      }),
    );
    await refreshLines(tx, method);
  }
  // The rework routings go with the new version.
  await copyReworks(tx, source.id, method.id, operationIds);

  await recordEvent(tx, {
    workspaceId: source.workspaceId,
    recordType: ITEM_RECORD_TYPE,
    recordId: target.id,
    action: "method_created",
    actorId: input.actorId ?? null,
    changes: {
      version: { from: null, to: method.version },
      copiedFrom: {
        itemId: source.itemId,
        methodId: source.id,
        version: source.version,
      },
      ...(changeId ? { changeId } : {}),
    },
  });

  const activation =
    input.status === "active"
      ? await activateMethod(tx, {
          methodId: method.id,
          actorId: input.actorId ?? null,
        })
      : null;
  return { method: activation?.method ?? method, activation };
}
