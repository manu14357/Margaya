import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import db from "../database";
import {
  controlledDocumentLinkTable,
  controlledDocumentRevisionTable,
  controlledDocumentTable,
  itemFileMetaTable,
  itemMethodOperationTable,
  recordAttachmentTable,
} from "../database/schema";
import { canReadFile, memberRole } from "../record-file/service";
import { mayReadCopy } from "./body";
import type { Viewer } from "./service";

/** Where documents apply; several at once for an operation on the floor. */
export type InForceTarget = {
  itemId?: string | null;
  /** Every operation of one method version. */
  methodId?: string | null;
  /** One operation of a method. */
  operationId?: string | null;
  workInstructionId?: string | null;
};

/**
 * The documents in force for an item, the operations of a method and a work
 * instruction, by number, each once. A link to an operation counts for the
 * same operation in every version of the method.
 */
export async function documentsInForce(
  workspaceId: string,
  viewer: Viewer,
  target: InForceTarget,
) {
  const ofMethod = target.methodId
    ? eq(itemMethodOperationTable.methodId, target.methodId)
    : target.operationId
      ? eq(itemMethodOperationTable.id, target.operationId)
      : null;
  const operations = ofMethod
    ? await db
        .select({
          id: itemMethodOperationTable.id,
          lineageId: itemMethodOperationTable.lineageId,
        })
        .from(itemMethodOperationTable)
        .where(
          and(eq(itemMethodOperationTable.workspaceId, workspaceId), ofMethod),
        )
    : [];
  const links = [
    ...(target.itemId
      ? [eq(controlledDocumentLinkTable.itemId, target.itemId)]
      : []),
    ...(target.workInstructionId
      ? [
          eq(
            controlledDocumentLinkTable.workInstructionId,
            target.workInstructionId,
          ),
        ]
      : []),
    ...(operations.length > 0
      ? [
          inArray(
            itemMethodOperationTable.lineageId,
            operations.map((row) => row.lineageId),
          ),
        ]
      : []),
  ];
  if (links.length === 0) return [];
  const rows = await db
    .select({
      id: controlledDocumentTable.id,
      number: controlledDocumentTable.number,
      title: controlledDocumentTable.title,
      kind: controlledDocumentTable.kind,
      lineageId: itemMethodOperationTable.lineageId,
      revision: {
        id: controlledDocumentRevisionTable.id,
        number: controlledDocumentRevisionTable.revision,
        effectiveFrom: controlledDocumentRevisionTable.effectiveFrom,
        bodyPageId: controlledDocumentRevisionTable.bodyPageId,
        copied: sql<boolean>`${controlledDocumentRevisionTable.bodyMarkdown} is not null`,
        bodyProjectId: controlledDocumentRevisionTable.bodyProjectId,
        bodyRestricted: controlledDocumentRevisionTable.bodyRestricted,
      },
      file: {
        id: recordAttachmentTable.id,
        name: recordAttachmentTable.fileName,
        mimeType: recordAttachmentTable.mimeType,
        size: recordAttachmentTable.size,
      },
      readRoles: itemFileMetaTable.readRoles,
      writeRoles: itemFileMetaTable.writeRoles,
    })
    .from(controlledDocumentLinkTable)
    .innerJoin(
      controlledDocumentTable,
      eq(controlledDocumentTable.id, controlledDocumentLinkTable.documentId),
    )
    .innerJoin(
      controlledDocumentRevisionTable,
      and(
        eq(
          controlledDocumentRevisionTable.documentId,
          controlledDocumentTable.id,
        ),
        eq(controlledDocumentRevisionTable.status, "effective"),
      ),
    )
    .leftJoin(
      itemMethodOperationTable,
      eq(itemMethodOperationTable.id, controlledDocumentLinkTable.operationId),
    )
    .leftJoin(
      recordAttachmentTable,
      eq(recordAttachmentTable.id, controlledDocumentRevisionTable.bodyFileId),
    )
    .leftJoin(
      itemFileMetaTable,
      eq(itemFileMetaTable.fileId, recordAttachmentTable.id),
    )
    .where(
      and(
        eq(controlledDocumentLinkTable.workspaceId, workspaceId),
        or(...links),
      ),
    )
    .orderBy(asc(controlledDocumentTable.number));
  const role = rows.some((row) => row.file)
    ? await memberRole(viewer.userId, workspaceId)
    : null;
  const found = new Map<string, ReturnType<typeof entry>>();
  const entry = (row: (typeof rows)[number]) => ({
    id: row.id,
    number: row.number,
    title: row.title,
    kind: row.kind,
    revisionId: row.revision.id,
    revision: row.revision.number,
    effectiveFrom: row.revision.effectiveFrom,
    file:
      row.file &&
      canReadFile(
        { readRoles: row.readRoles, writeRoles: row.writeRoles },
        role,
      )
        ? { ...row.file, size: Number(row.file.size) }
        : null,
    /** The kept copy of a page, when this person may read it. */
    hasText: row.revision.copied && mayReadCopy(row.revision, viewer),
    operationIds: [] as string[],
  });
  for (const row of rows) {
    const document = found.get(row.id) ?? entry(row);
    found.set(row.id, document);
    for (const operation of operations) {
      if (
        operation.lineageId === row.lineageId &&
        !document.operationIds.includes(operation.id)
      ) {
        document.operationIds.push(operation.id);
      }
    }
  }
  return [...found.values()];
}
