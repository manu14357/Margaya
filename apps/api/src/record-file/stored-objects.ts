import { inArray } from "drizzle-orm";
import db from "../database";
import { recordAttachmentTable } from "../database/schema";
import { modelKeysInUse } from "../model-conversion/queue";
import { deleteS3Keys } from "../storage/cleanup-assets";
import { recordPendingUpload } from "../storage/upload-sweep";

// A stored object of a record file may have several owners: a new item
// revision starts with the 3D models and picture of the one before it, and
// its rows point at the same objects (carry.ts). The rows are the reference
// count, so nothing here or in the upload sweep deletes bytes a row names.

/** Of these keys, the ones no file and no converted model uses. */
async function unusedKeys(keys: string[]): Promise<string[]> {
  const [files, models] = await Promise.all([
    db
      .select({ key: recordAttachmentTable.objectKey })
      .from(recordAttachmentTable)
      .where(inArray(recordAttachmentTable.objectKey, keys)),
    modelKeysInUse(keys),
  ]);
  const used = new Set([...files.map((row) => row.key), ...models]);
  return keys.filter((key) => !used.has(key));
}

/**
 * Deletes the objects no row uses any more. Call it after the rows that
 * used them are gone and committed: of two revisions dropping the same file
 * at once, the later commit then sees no owner left. What storage refuses
 * is left to the upload sweep, which asks the same question again.
 */
export async function removeStoredObjects(
  keys: ReadonlyArray<string | null>,
): Promise<void> {
  const list = [...new Set(keys.filter((key): key is string => Boolean(key)))];
  if (list.length === 0) return;
  const unused = await unusedKeys(list);
  if (unused.length === 0) return;
  const results = await deleteS3Keys(unused);
  for (const [at, result] of results.entries()) {
    if (result.status === "rejected") {
      await recordPendingUpload(unused[at] as string);
    }
  }
}
