import { and, eq, inArray, sql } from "drizzle-orm";
import db from "../database";
import {
  itemFileMetaTable,
  recordAttachmentTable,
  recordEventTable,
} from "../database/schema";
import { canReadFile, type RecordRef } from "./service";

const FILE_ACTIONS = new Set([
  "file_added",
  "file_updated",
  "file_removed",
  "thumbnail_added",
]);

/**
 * A record's history entries as this role may read them: an entry about a
 * file the role can't open keeps its place but says nothing of the file. For
 * a file since deleted, its "file_removed" entry decides: it carries the name
 * only when the file was open to everyone.
 */
export async function hideRestrictedFiles<
  T extends { action: string; changes: Record<string, unknown> },
>(ref: RecordRef, role: string | null, events: readonly T[]): Promise<T[]> {
  const fileIdOf = (event: T) =>
    FILE_ACTIONS.has(event.action) && typeof event.changes.fileId === "string"
      ? event.changes.fileId
      : null;
  const ids = [
    ...new Set(events.map(fileIdOf).filter((id): id is string => id !== null)),
  ];
  const readable = new Set<string>();
  if (ids.length > 0) {
    const [files, removed] = await Promise.all([
      db
        .select({
          id: recordAttachmentTable.id,
          readRoles: itemFileMetaTable.readRoles,
          writeRoles: itemFileMetaTable.writeRoles,
        })
        .from(recordAttachmentTable)
        .leftJoin(
          itemFileMetaTable,
          eq(itemFileMetaTable.fileId, recordAttachmentTable.id),
        )
        .where(
          and(
            eq(recordAttachmentTable.workspaceId, ref.workspaceId),
            inArray(recordAttachmentTable.id, ids),
          ),
        ),
      db
        .select({ fileId: sql<string>`${recordEventTable.changes}->>'fileId'` })
        .from(recordEventTable)
        .where(
          and(
            eq(recordEventTable.workspaceId, ref.workspaceId),
            eq(recordEventTable.recordType, ref.recordType),
            eq(recordEventTable.recordId, ref.recordId),
            eq(recordEventTable.action, "file_removed"),
            inArray(sql`${recordEventTable.changes}->>'fileId'`, ids),
            sql`${recordEventTable.changes}->>'fileName' is not null`,
          ),
        ),
    ]);
    for (const file of files)
      if (canReadFile(file, role)) readable.add(file.id);
    for (const entry of removed) readable.add(entry.fileId);
  }
  return events.map((event) => {
    if (!FILE_ACTIONS.has(event.action)) return event;
    const fileId = fileIdOf(event);
    return fileId && readable.has(fileId) ? event : { ...event, changes: {} };
  });
}
