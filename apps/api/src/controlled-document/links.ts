import { asc, eq, sql } from "drizzle-orm";
import type { Context } from "hono";
import { readableRecordTypes, recordViewer } from "../app-record/access";
import { getAppRecordType, visibleSummaries } from "../app-record/registry";
import db from "../database";
import {
  controlledDocumentLinkTable,
  itemMethodOperationTable,
  itemMethodTable,
  itemTable,
  workInstructionTable,
} from "../database/schema";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { enabledWorkspaceApps } from "../workspace-app/gate";

/**
 * Which of these records the caller may read: the right of their app, the
 * app switched on, and the record's own visibility.
 */
async function readableIds(
  c: Context,
  workspaceId: string,
  wanted: { type: string; ids: readonly string[] }[],
): Promise<Set<string>> {
  const asked = wanted.filter(({ ids }) => ids.length > 0);
  const definitions = asked.flatMap(({ type }) => getAppRecordType(type) ?? []);
  if (definitions.length === 0) return new Set();
  const readable = await readableRecordTypes(
    c,
    workspaceId,
    await enabledWorkspaceApps(workspaceId),
    definitions,
  );
  const viewer = await recordViewer(c.get("userId"), workspaceId);
  const seen = new Set<string>();
  for (const definition of readable) {
    const ids = asked.find(({ type }) => type === definition.type)?.ids ?? [];
    const loaded = await definition.load(workspaceId, [...ids]);
    for (const { id } of await visibleSummaries(
      definition,
      viewer,
      loaded.values(),
    )) {
      seen.add(`${definition.type}|${id}`);
    }
  }
  return seen;
}

/**
 * What a document is used for. A target the caller may not read keeps its
 * name and ids to itself: only its kind is said.
 */
export async function documentLinks(
  c: Context,
  document: { id: string; workspaceId: string },
) {
  const rows = await db
    .select({
      id: controlledDocumentLinkTable.id,
      targetType: controlledDocumentLinkTable.targetType,
      operationId: controlledDocumentLinkTable.operationId,
      workInstructionId: controlledDocumentLinkTable.workInstructionId,
      itemId: itemTable.id,
      itemNumber: itemTable.number,
      itemName: itemTable.name,
      operationName: itemMethodOperationTable.name,
      operationPosition: itemMethodOperationTable.position,
      instructionNumber: workInstructionTable.number,
      instructionName: workInstructionTable.name,
    })
    .from(controlledDocumentLinkTable)
    .leftJoin(
      itemMethodOperationTable,
      eq(itemMethodOperationTable.id, controlledDocumentLinkTable.operationId),
    )
    .leftJoin(
      itemMethodTable,
      eq(itemMethodTable.id, itemMethodOperationTable.methodId),
    )
    .leftJoin(
      itemTable,
      eq(
        itemTable.id,
        sql`coalesce(${controlledDocumentLinkTable.itemId}, ${itemMethodTable.itemId})`,
      ),
    )
    .leftJoin(
      workInstructionTable,
      eq(
        workInstructionTable.id,
        controlledDocumentLinkTable.workInstructionId,
      ),
    )
    .where(eq(controlledDocumentLinkTable.documentId, document.id))
    .orderBy(asc(controlledDocumentLinkTable.createdAt));
  const [readable, readsMethods] = await Promise.all([
    readableIds(c, document.workspaceId, [
      { type: "item", ids: rows.flatMap((row) => row.itemId ?? []) },
      {
        type: "work_instruction",
        ids: rows.flatMap((row) => row.workInstructionId ?? []),
      },
    ]),
    hasWorkspacePermission(c, { item_method: ["read"] }),
  ]);
  return rows.map((row) => {
    const item = `${row.itemNumber ?? ""} ${row.itemName ?? ""}`.trim();
    const seesItem = readable.has(`item|${row.itemId}`);
    const target =
      row.targetType === "work_instruction"
        ? readable.has(`work_instruction|${row.workInstructionId}`) && {
            targetId: row.workInstructionId,
            itemId: null,
            label:
              `${row.instructionNumber ?? ""} ${row.instructionName ?? ""}`.trim(),
          }
        : row.targetType === "operation"
          ? seesItem &&
            readsMethods && {
              targetId: row.operationId,
              itemId: row.itemId,
              label:
                `${item} · ${row.operationPosition ?? ""} ${row.operationName ?? ""}`.trim(),
            }
          : seesItem && {
              targetId: row.itemId,
              itemId: row.itemId,
              label: item,
            };
    return {
      id: row.id,
      targetType: row.targetType,
      ...(target || { targetId: null, itemId: null, label: null }),
    };
  });
}
