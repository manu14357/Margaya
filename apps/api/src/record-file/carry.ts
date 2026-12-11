import { createId } from "@paralleldrive/cuid2";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import {
  itemFileMetaTable,
  recordAttachmentTable,
  recordFileModelTable,
} from "../database/schema";
import { isModelFileName } from "../storage/s3";
import type { RecordRef, Transaction } from "./service";

/**
 * Gives a new revision the 3D model files and the chosen picture of the one
 * before it, inside the transaction that creates it. Documents stay behind:
 * a drawing or certificate speaks about one revision.
 *
 * The new rows point at the same stored objects instead of copies, so the
 * transaction never talks to storage (no half-made revision when storage is
 * down, no long hold of the caller's locks) and a 200 MB assembly is stored
 * once. Deleting on either side keeps the bytes while the other uses them
 * (stored-objects.ts).
 *
 * Returns the new id of the picture, or null when there was none.
 */
export async function carryRecordFiles(
  tx: Transaction,
  input: {
    from: RecordRef;
    toRecordId: string;
    thumbnailFileId: string | null;
  },
): Promise<{ thumbnailFileId: string | null }> {
  const { from, toRecordId, thumbnailFileId } = input;
  // Share locks: a delete or a finished conversion of a source waits for
  // this transaction, and then counts the rows written here.
  const sources = (
    await tx
      .select()
      .from(recordAttachmentTable)
      .where(
        and(
          eq(recordAttachmentTable.workspaceId, from.workspaceId),
          eq(recordAttachmentTable.recordType, from.recordType),
          eq(recordAttachmentTable.recordId, from.recordId),
          or(
            eq(recordAttachmentTable.kind, "file"),
            thumbnailFileId
              ? eq(recordAttachmentTable.id, thumbnailFileId)
              : undefined,
          ),
        ),
      )
      .orderBy(asc(recordAttachmentTable.id))
      .for("share")
  ).filter(
    (file) => file.id === thumbnailFileId || isModelFileName(file.fileName),
  );
  if (sources.length === 0) return { thumbnailFileId: null };
  const sourceIds = sources.map((file) => file.id);

  const newIds = new Map(sourceIds.map((id) => [id, createId()]));
  await tx.insert(recordAttachmentTable).values(
    // Who added the file and when stays: that is also the files' order.
    sources.map((file) => ({
      ...file,
      id: newIds.get(file.id) as string,
      recordId: toRecordId,
    })),
  );

  const metas = await tx
    .select()
    .from(itemFileMetaTable)
    .where(inArray(itemFileMetaTable.fileId, sourceIds));
  if (metas.length > 0) {
    await tx.insert(itemFileMetaTable).values(
      metas.map((meta) => ({
        ...meta,
        fileId: newIds.get(meta.fileId) as string,
        // The new revision is a draft: its files must be replaceable.
        released: false,
        releasedAt: null,
        releasedBy: null,
      })),
    );
  }

  // The web model is made of the same bytes, so it carries over. One still
  // being made is not: listing the new revision's files queues its own.
  const models = await tx
    .select()
    .from(recordFileModelTable)
    .where(
      and(
        inArray(recordFileModelTable.fileId, sourceIds),
        inArray(recordFileModelTable.status, ["ready", "failed"]),
      ),
    )
    .orderBy(asc(recordFileModelTable.fileId))
    .for("share");
  if (models.length > 0) {
    await tx.insert(recordFileModelTable).values(
      models.map((model) => ({
        ...model,
        fileId: newIds.get(model.fileId) as string,
      })),
    );
  }
  return {
    thumbnailFileId: thumbnailFileId
      ? (newIds.get(thumbnailFileId) ?? null)
      : null,
  };
}

/**
 * Copies the named files of a record onto another one, inside the
 * transaction that makes it, for a record whose own text points at them. Like
 * carryRecordFiles, the new rows share the stored objects. Returns the new id
 * of each file; an id that is not a file of the record is left out.
 */
export async function copyRecordFiles(
  tx: Transaction,
  input: { from: RecordRef; toRecordId: string; fileIds: readonly string[] },
): Promise<Map<string, string>> {
  const { from, toRecordId } = input;
  if (input.fileIds.length === 0) return new Map();
  const sources = await tx
    .select()
    .from(recordAttachmentTable)
    .where(
      and(
        eq(recordAttachmentTable.workspaceId, from.workspaceId),
        eq(recordAttachmentTable.recordType, from.recordType),
        eq(recordAttachmentTable.recordId, from.recordId),
        inArray(recordAttachmentTable.id, [...new Set(input.fileIds)]),
      ),
    )
    .orderBy(asc(recordAttachmentTable.id))
    .for("share");
  if (sources.length === 0) return new Map();
  const newIds = new Map(sources.map((file) => [file.id, createId()]));
  await tx.insert(recordAttachmentTable).values(
    sources.map((file) => ({
      ...file,
      id: newIds.get(file.id) as string,
      recordId: toRecordId,
    })),
  );
  // Who may open a file stays with the copy; its release does not.
  const metas = await tx
    .select()
    .from(itemFileMetaTable)
    .where(inArray(itemFileMetaTable.fileId, [...newIds.keys()]));
  if (metas.length > 0) {
    await tx.insert(itemFileMetaTable).values(
      metas.map((meta) => ({
        ...meta,
        fileId: newIds.get(meta.fileId) as string,
        released: false,
        releasedAt: null,
        releasedBy: null,
      })),
    );
  }
  return newIds;
}
