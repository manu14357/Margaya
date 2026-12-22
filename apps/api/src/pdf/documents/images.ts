import { and, eq } from "drizzle-orm";
import db from "../../database";
import {
  geometryModelTable,
  recordAttachmentTable,
  recordFileModelTable,
} from "../../database/schema";
import { geometryFileColumns, geometryKey } from "../../geometry/files";
import { getPrivateObject } from "../../storage/s3";
import { isRasterImage } from "../render";

/** Images larger than this are left off the page rather than embedded. */
export const MAX_PRINT_IMAGE_BYTES = 4 * 1024 * 1024;

/**
 * A record file's bytes for printing (a thumbnail), or with `model` the
 * picture the server drew of that 3D file, when it is a PNG or JPEG of this
 * workspace no larger than the cap; otherwise null, and the
 * document prints without it. Any storage error is a miss: an image never
 * fails a print.
 */
export async function loadRecordImage(
  workspaceId: string,
  fileId: string,
  source: "thumbnail" | "model" = "thumbnail",
): Promise<Uint8Array | null> {
  try {
    const [row] = await db
      .select({
        objectKey: recordAttachmentTable.objectKey,
        size: recordAttachmentTable.size,
        posterKey: recordFileModelTable.posterKey,
        geometry: geometryFileColumns,
      })
      .from(recordAttachmentTable)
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
          eq(recordAttachmentTable.id, fileId),
          eq(recordAttachmentTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!row) return null;
    if (source === "thumbnail" && row.size > MAX_PRINT_IMAGE_BYTES) return null;
    const key =
      source === "model"
        ? ((row.geometry && geometryKey(row.geometry, "poster")) ??
          row.posterKey)
        : row.objectKey;
    if (!key) return null;
    const object = await getPrivateObject(key);
    const bytes = new Uint8Array(
      await new Response(object.body as BodyInit).arrayBuffer(),
    );
    if (bytes.byteLength > MAX_PRINT_IMAGE_BYTES) return null;
    return isRasterImage(bytes) ? bytes : null;
  } catch {
    return null;
  }
}
