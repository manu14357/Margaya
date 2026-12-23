import { and, desc, eq, inArray, isNotNull, or } from "drizzle-orm";
import db from "../database";
import {
  geometryModelTable,
  itemFileMetaTable,
  itemTable,
  recordAttachmentTable,
  recordFileModelTable,
} from "../database/schema";
import { canReadFile } from "../record-file/service";
import { ITEM_RECORD_TYPE } from "./types";

// The picture an item shows: the thumbnail a person chose, else the one the
// server drew of its newest 3D model. It is worked out on every read, so it
// goes with the model and never needs undoing. Only a file the caller may
// open is named; the bytes come from the file's own routes, which check the
// caller again.

export type ItemPicture = {
  fileId: string;
  /** Where the bytes are: the file itself, or the model's picture. */
  source: "thumbnail" | "model";
};

/** The picture of each item for a caller holding `role`; none is left out. */
export async function itemPictures(
  workspaceId: string,
  items: ReadonlyArray<{ id: string; thumbnailFileId: string | null }>,
  role: string | null,
): Promise<Map<string, ItemPicture>> {
  const chosen = items
    .map((item) => item.thumbnailFileId)
    .filter((id): id is string => id !== null);
  const without = items
    .filter((item) => item.thumbnailFileId === null)
    .map((item) => item.id);
  const pictures = new Map<string, ItemPicture>();
  if (items.length === 0) return pictures;
  const rows = await db
    .select({
      id: recordAttachmentTable.id,
      recordId: recordAttachmentTable.recordId,
      readRoles: itemFileMetaTable.readRoles,
      writeRoles: itemFileMetaTable.writeRoles,
    })
    .from(recordAttachmentTable)
    .leftJoin(
      itemFileMetaTable,
      eq(itemFileMetaTable.fileId, recordAttachmentTable.id),
    )
    .leftJoin(
      recordFileModelTable,
      eq(recordFileModelTable.fileId, recordAttachmentTable.id),
    )
    .leftJoin(
      geometryModelTable,
      eq(geometryModelTable.fileId, recordAttachmentTable.id),
    )
    .where(
      and(
        eq(recordAttachmentTable.workspaceId, workspaceId),
        eq(recordAttachmentTable.recordType, ITEM_RECORD_TYPE),
        or(
          chosen.length > 0
            ? inArray(recordAttachmentTable.id, chosen)
            : undefined,
          without.length > 0
            ? and(
                inArray(recordAttachmentTable.recordId, without),
                or(
                  isNotNull(recordFileModelTable.posterKey),
                  isNotNull(geometryModelTable.posterBytes),
                ),
              )
            : undefined,
        ),
      ),
    )
    .orderBy(
      desc(recordAttachmentTable.createdAt),
      desc(recordAttachmentTable.id),
    );
  const picked = new Set(chosen);
  for (const row of rows) {
    // A chosen picture the caller may not open shows nothing: falling back
    // would pass another picture off as the one that was chosen.
    if (pictures.has(row.recordId) || !canReadFile(row, role)) continue;
    pictures.set(row.recordId, {
      fileId: row.id,
      source: picked.has(row.id) ? "thumbnail" : "model",
    });
  }
  return pictures;
}

/** The items with the picture each shows this caller, or null. */
export async function withPictures<
  T extends { id: string; thumbnailFileId: string | null },
>(workspaceId: string, items: readonly T[], role: string | null) {
  const pictures = await itemPictures(workspaceId, items, role);
  return items.map((item) => ({
    ...item,
    picture: pictures.get(item.id) ?? null,
  }));
}

/**
 * The pictures of items named only by id, for lines that show an item: a
 * BOM line, a quote line, a card on the floor. Files limited to some roles
 * are left out, as these lists don't know who reads them.
 */
export async function picturesOfItems(
  workspaceId: string,
  itemIds: readonly (string | null | undefined)[],
): Promise<Map<string, ItemPicture>> {
  const ids = [...new Set(itemIds.filter((id): id is string => !!id))];
  if (ids.length === 0) return new Map();
  const items = await db
    .select({ id: itemTable.id, thumbnailFileId: itemTable.thumbnailFileId })
    .from(itemTable)
    .where(
      and(eq(itemTable.workspaceId, workspaceId), inArray(itemTable.id, ids)),
    );
  return itemPictures(workspaceId, items, null);
}
