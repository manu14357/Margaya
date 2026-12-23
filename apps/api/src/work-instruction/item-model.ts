import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { recordAttachmentTable } from "../database/schema";
import { copyRecordFiles } from "../record-file/carry";
import { openableFile } from "../record-file/open-file";
import {
  loadRecordFile,
  RECORD_FILE_NOT_FOUND,
  type RecordFileRow,
} from "../record-file/service";
import { announce } from "./steps";
import { WORK_INSTRUCTION_RECORD_TYPE } from "./types";
import { ARCHIVED, loadInstruction } from "./versions";

// A step's 3D view shows a file of the instruction, so published versions
// keep their model whatever happens to the item. The item's model comes in
// as a copy that shares the stored bytes and what was read from them.

const ITEM_RECORD_TYPE = "item";

/** The instruction's copy of a file of its item; one copy per file. */
export async function useItemModel(
  c: Context,
  ref: { workspaceId: string; instructionId: string },
  fileId: string,
): Promise<RecordFileRow> {
  const instruction = await loadInstruction(
    db,
    ref.workspaceId,
    ref.instructionId,
  );
  if (instruction.archivedAt) {
    throw new HTTPException(409, { message: ARCHIVED });
  }
  // Only a file the caller may open; anything else is as missing.
  const source = await openableFile(c, ref.workspaceId, fileId);
  if (
    source.recordType !== ITEM_RECORD_TYPE ||
    source.recordId !== instruction.itemId ||
    source.kind !== "file"
  ) {
    throw new HTTPException(404, { message: RECORD_FILE_NOT_FOUND });
  }
  const copyId = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: recordAttachmentTable.id })
      .from(recordAttachmentTable)
      .where(
        and(
          eq(recordAttachmentTable.workspaceId, ref.workspaceId),
          eq(recordAttachmentTable.recordType, WORK_INSTRUCTION_RECORD_TYPE),
          eq(recordAttachmentTable.recordId, instruction.id),
          eq(recordAttachmentTable.objectKey, source.objectKey),
          eq(recordAttachmentTable.kind, "file"),
        ),
      )
      .limit(1);
    if (existing) return existing.id;
    const ids = await copyRecordFiles(tx, {
      from: {
        workspaceId: ref.workspaceId,
        recordType: ITEM_RECORD_TYPE,
        recordId: instruction.itemId as string,
      },
      toRecordType: WORK_INSTRUCTION_RECORD_TYPE,
      toRecordId: instruction.id,
      fileIds: [source.id],
    });
    return ids.get(source.id) ?? null;
  });
  const copy = copyId ? await loadRecordFile(ref.workspaceId, copyId) : null;
  if (!copy) throw new HTTPException(404, { message: RECORD_FILE_NOT_FOUND });
  await announce(instruction);
  return copy;
}
